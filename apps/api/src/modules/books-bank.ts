import { createHash, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import {
  LEDGER_BASE_CURRENCY,
  bankAcceptSchema,
  bankImportSchema,
  bankMatchSchema,
  bankPostSchema,
  bankReconcileSchema,
  bankWorkspaceQuerySchema,
  cashCountSchema,
  signedMoneyString,
  uuid,
  voidReasonSchema,
  type BankAccountSummaryDto,
  type BankBookLineDto,
  type BankLayout,
  type BankReconciliationDto,
  type BankReconciliationPreviewDto,
  type BankStatementLineDto,
  type BankSuggestionDto,
  type BankWorkspaceDto,
} from '@tsm/shared';
import { z } from 'zod';
import { getAuth } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { AppError, invalidState, notFound } from '../lib/errors';
import { prisma, type Db, type Tx } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { dateFromIso, decimalString, iso, isoDateOnly, optionalIso } from '../lib/serialize';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from '../services/audit';
import { postToLedger } from '../services/ledger-posting';
import { printAmount, renderLedgerPdf, type LedgerPrintable } from '../services/ledger-pdf';
import { longDate } from '../services/ledger-statements';
import { pdfCompany } from '../services/pdf-company';

/**
 * Bank reconciliation: import a bank's statement, match its lines to the books, post what
 * only the bank knew about (charges, interest), and prove the books agree with the bank
 * at a date. Matches live in their own tables; posted journal lines are never touched.
 */
export const booksBankRouter = Router();

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const ZERO = new Prisma.Decimal(0);
const DAY = 86_400_000;
const today = () => isoDateOnly(new Date());
/** How far apart a statement line and a book line may be dated and still be suggested. */
const SUGGEST_DAYS = 3;
const BOOK_LINE_LIMIT = 3000;

async function bankAccount(db: Db, id: string) {
  const a = await db.ledgerAccount.findUnique({ where: { id }, select: { id: true, code: true, name: true, group: true, isPosting: true } });
  if (!a || a.group !== 'bank_cash' || !a.isPosting) throw notFound('The bank or cash account');
  return a;
}

/** The latest finished (not reopened) reconciliation date of an account. */
async function lockedTo(db: Db, accountId: string) {
  const r = await db.bankReconciliation.findFirst({ where: { accountId, reopenedAt: null }, orderBy: { date: 'desc' }, select: { date: true } });
  return r ? isoDateOnly(r.date) : null;
}

async function summaries(db: Db): Promise<BankAccountSummaryDto[]> {
  const accounts = await db.ledgerAccount.findMany({ where: { group: 'bank_cash', isPosting: true, isActive: true }, orderBy: { code: 'asc' } });
  return Promise.all(accounts.map((a) => summary(db, a)));
}

async function summary(db: Db, a: { id: string; code: string; name: string }): Promise<BankAccountSummaryDto> {
  const [balance, last, unmatchedStatement, unmatchedBook, rec] = await Promise.all([
    db.$queryRaw<{ amount: Prisma.Decimal | null }[]>`
      SELECT SUM(l."debit" - l."credit") AS amount FROM journal_lines l JOIN journal_entries e ON e."id" = l."entryId"
      WHERE e."status" = 'posted' AND l."accountId" = ${a.id}::uuid`,
    db.bankStatementLine.findFirst({ where: { accountId: a.id }, orderBy: [{ date: 'desc' }], select: { date: true, balance: true } }),
    db.bankStatementLine.count({ where: { accountId: a.id, matchId: null } }),
    db.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM journal_lines l JOIN journal_entries e ON e."id" = l."entryId"
      LEFT JOIN bank_match_journal_lines m ON m."journalLineId" = l."id"
      WHERE e."status" = 'posted' AND l."accountId" = ${a.id}::uuid AND m."journalLineId" IS NULL`,
    lockedTo(db, a.id),
  ]);
  return {
    accountId: a.id,
    code: a.code,
    name: a.name,
    bookBalance: decimalString(D(balance[0]?.amount)),
    lastStatementDate: last ? isoDateOnly(last.date) : null,
    lastStatementBalance: last?.balance ? decimalString(last.balance) : null,
    unmatchedStatementLines: unmatchedStatement,
    unmatchedBookLines: Number(unmatchedBook[0]?.n ?? 0),
    lastReconciledDate: rec,
  };
}

booksBankRouter.get('/bank/accounts', async (_req, res) => {
  ok(res, await summaries(prisma));
});

// ── Lines ─────────────────────────────────────────────────────────────────────

interface BookRow {
  id: string;
  entryId: string;
  number: string;
  date: Date;
  memo: string;
  reference: string | null;
  amount: Prisma.Decimal;
  matchId: string | null;
  reversesId: string | null;
  reversedById: string | null;
}

async function bookLines(db: Db, accountId: string, opts: { dateTo?: string; unmatchedOnly?: boolean } = {}) {
  return db.$queryRaw<BookRow[]>`
    SELECT l."id", e."id" AS "entryId", e."number", e."date", e."memo", e."reference",
      l."debit" - l."credit" AS amount, m."matchId", e."reversesId", r."id" AS "reversedById"
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    LEFT JOIN journal_entries r ON r."reversesId" = e."id"
    LEFT JOIN bank_match_journal_lines m ON m."journalLineId" = l."id"
    WHERE e."status" = 'posted' AND l."accountId" = ${accountId}::uuid
      ${opts.dateTo ? Prisma.sql`AND e."date" <= ${opts.dateTo}::date` : Prisma.empty}
      ${opts.unmatchedOnly ? Prisma.sql`AND m."matchId" IS NULL` : Prisma.empty}
    ORDER BY e."date", e."number", l."lineNo"
    LIMIT ${BOOK_LINE_LIMIT}`;
}

/** Hide an entry and its reversal when neither went through the bank: they cancel out. */
function withoutCancelledPairs(rows: BookRow[]) {
  const unmatched = new Set(rows.filter((r) => !r.matchId).map((r) => r.entryId));
  return rows.filter((r) => {
    if (r.matchId) return true;
    if (r.reversedById && unmatched.has(r.reversedById)) return false;
    if (r.reversesId && unmatched.has(r.reversesId)) return false;
    return true;
  });
}

const bookDto = (r: BookRow, locked: boolean): BankBookLineDto => ({
  id: r.id,
  entryId: r.entryId,
  number: r.number,
  date: isoDateOnly(r.date),
  memo: r.memo,
  reference: r.reference,
  amount: decimalString(r.amount),
  matchId: r.matchId,
  locked,
});

type StatementRow = { id: string; date: Date; description: string; reference: string | null; amount: Prisma.Decimal; balance: Prisma.Decimal | null; matchId: string | null };
const statementDto = (l: StatementRow, locked: boolean): BankStatementLineDto => ({
  id: l.id,
  date: isoDateOnly(l.date),
  description: l.description,
  reference: l.reference,
  amount: decimalString(l.amount),
  balance: l.balance ? decimalString(l.balance) : null,
  matchId: l.matchId,
  locked,
});

const words = (s: string | null | undefined) =>
  new Set(
    (s ?? '')
      .toUpperCase()
      .split(/[^A-Z0-9-]+/)
      .filter((w) => w.length >= 4 && /\d/.test(w)),
  );

/**
 * Suggested pairs: the same amount, dated within a few days, a shared reference scoring
 * higher. Each line is suggested at most once, best pairs first.
 */
export function suggestMatches(
  statement: { id: string; date: string; amount: string; description: string; reference: string | null }[],
  book: { id: string; date: string; amount: string; number: string; reference: string | null; memo: string }[],
): BankSuggestionDto[] {
  const candidates: BankSuggestionDto[] = [];
  for (const s of statement) {
    const sWords = new Set([...words(s.description), ...words(s.reference)]);
    for (const b of book) {
      if (!D(s.amount).eq(D(b.amount))) continue;
      const days = Math.abs(Date.parse(s.date) - Date.parse(b.date)) / DAY;
      if (days > SUGGEST_DAYS) continue;
      const bWords = [...words(b.reference), ...words(b.number), ...words(b.memo)];
      const shared = bWords.some((w) => sWords.has(w));
      candidates.push({ statementLineId: s.id, journalLineId: b.id, score: 100 - Math.round(days) * 10 + (shared ? 30 : 0) });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const usedS = new Set<string>();
  const usedB = new Set<string>();
  const out: BankSuggestionDto[] = [];
  for (const c of candidates) {
    if (usedS.has(c.statementLineId) || usedB.has(c.journalLineId)) continue;
    usedS.add(c.statementLineId);
    usedB.add(c.journalLineId);
    out.push(c);
  }
  return out;
}

booksBankRouter.get('/bank/:accountId/workspace', async (req, res) => {
  const account = await bankAccount(prisma, parse(uuid, req.params.accountId));
  const q = parse(bankWorkspaceQuerySchema, req.query);
  const locked = await lockedTo(prisma, account.id);
  const isLocked = (date: Date) => Boolean(locked && isoDateOnly(date) <= locked);
  const [statementRows, books, layout, recs] = await Promise.all([
    prisma.bankStatementLine.findMany({
      where: { accountId: account.id, ...(q.showMatched ? {} : { matchId: null }), ...(q.dateTo ? { date: { lte: dateFromIso(q.dateTo) } } : {}) },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      take: BOOK_LINE_LIMIT,
    }),
    bookLines(prisma, account.id, { dateTo: q.dateTo, unmatchedOnly: !q.showMatched }),
    prisma.bankImportLayout.findUnique({ where: { accountId: account.id } }),
    reconciliations(prisma, account.id),
  ]);
  const shownBooks = withoutCancelledPairs(books);
  const statementLines = statementRows.map((l) => statementDto(l, Boolean(l.matchId) && isLocked(l.date)));
  const bookDtos = shownBooks.map((b) => bookDto(b, Boolean(b.matchId) && isLocked(b.date)));
  const dto: BankWorkspaceDto = {
    account: await summary(prisma, account),
    statementLines,
    bookLines: bookDtos,
    suggestions: suggestMatches(
      statementLines.filter((l) => !l.matchId),
      bookDtos.filter((b) => !b.matchId),
    ),
    layout: (layout?.layout as BankLayout | undefined) ?? null,
    reconciliations: recs,
  };
  ok(res, dto);
});

// ── Import ────────────────────────────────────────────────────────────────────

/** Fingerprints for statement lines; identical lines in one file are told apart by their order. */
export function fingerprints(rows: { date: string; description: string; reference?: string | null; amount: string; balance?: string | null }[]) {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = [r.date, D(r.amount).toFixed(2), r.description.trim().toUpperCase(), (r.reference ?? '').trim().toUpperCase(), r.balance ? D(r.balance).toFixed(2) : ''].join('|');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return createHash('sha1').update(`${base}|${n}`).digest('hex');
  });
}

booksBankRouter.post('/bank/import', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(bankImportSchema, req.body);
  const account = await bankAccount(prisma, input.accountId);
  const rows = input.rows.filter((r) => !D(r.amount).isZero());
  const prints = fingerprints(rows);
  const result = await prisma.$transaction(async (tx) => {
    const existing = new Set(
      (await tx.bankStatementLine.findMany({ where: { accountId: account.id, fingerprint: { in: prints } }, select: { fingerprint: true } })).map((r) => r.fingerprint),
    );
    const fresh = rows.map((r, i) => ({ r, fp: prints[i]! })).filter((x) => !existing.has(x.fp));
    await tx.bankImportLayout.upsert({
      where: { accountId: account.id },
      create: { accountId: account.id, layout: input.layout },
      update: { layout: input.layout },
    });
    if (!fresh.length) return { imported: 0, skipped: rows.length, statementId: null as string | null };
    const statement = await tx.bankStatement.create({
      data: {
        accountId: account.id,
        fileName: input.fileName,
        lineCount: fresh.length,
        importedById: ctx.profileId,
        lines: {
          create: fresh.map(({ r, fp }) => ({
            accountId: account.id,
            date: dateFromIso(r.date),
            description: r.description || '(no description)',
            reference: r.reference || null,
            amount: D(r.amount),
            balance: r.balance ? D(r.balance) : null,
            fingerprint: fp,
          })),
        },
      },
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'bank.statement_imported',
      entityType: 'bank_statement',
      entityId: statement.id,
      summary: `${fresh.length} statement lines imported for ${account.code} ${account.name} from ${input.fileName}`,
    });
    return { imported: fresh.length, skipped: rows.length - fresh.length, statementId: statement.id };
  });
  created(res, result);
});

booksBankRouter.get('/bank/:accountId/statements', async (req, res) => {
  const account = await bankAccount(prisma, parse(uuid, req.params.accountId));
  const rows = await prisma.bankStatement.findMany({
    where: { accountId: account.id },
    orderBy: { importedAt: 'desc' },
    take: 50,
    include: { _count: { select: { lines: { where: { matchId: { not: null } } } } } },
  });
  ok(
    res,
    rows.map((s) => ({ id: s.id, fileName: s.fileName, lineCount: s.lineCount, matched: s._count.lines, importedAt: iso(s.importedAt) })),
  );
});

/** Undo an import that was a mistake, while none of its lines is matched. */
booksBankRouter.delete('/bank/statements/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const s = await tx.bankStatement.findUnique({ where: { id }, include: { _count: { select: { lines: { where: { matchId: { not: null } } } } } } });
    if (!s) throw notFound('The statement');
    if (s._count.lines) throw invalidState('Some of its lines are matched. Unmatch them first.');
    await tx.bankStatement.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), { action: 'bank.statement_removed', entityType: 'bank_statement', entityId: id, summary: `Statement import ${s.fileName} removed` });
  });
  ok(res, { id });
});

// ── Matching ──────────────────────────────────────────────────────────────────

async function createMatch(tx: Tx, accountId: string, statementLineIds: string[], journalLineIds: string[], actorId: string, opts: { clearing?: boolean } = {}) {
  const statement = await tx.bankStatementLine.findMany({ where: { id: { in: statementLineIds }, accountId } });
  if (statement.length !== statementLineIds.length) throw invalidState('Some statement lines are not on this account.');
  if (statement.some((l) => l.matchId)) throw invalidState('Some statement lines are already matched.');
  const book = journalLineIds.length
    ? await tx.$queryRaw<{ id: string; amount: Prisma.Decimal; date: Date; matched: boolean }[]>`
        SELECT l."id", l."debit" - l."credit" AS amount, e."date", (m."journalLineId" IS NOT NULL) AS matched
        FROM journal_lines l JOIN journal_entries e ON e."id" = l."entryId"
        LEFT JOIN bank_match_journal_lines m ON m."journalLineId" = l."id"
        WHERE l."id" IN (${Prisma.join(journalLineIds.map((id) => Prisma.sql`${id}::uuid`))})
          AND l."accountId" = ${accountId}::uuid AND e."status" = 'posted'`
    : [];
  if (book.length !== journalLineIds.length) throw invalidState('Some book lines are not posted lines of this account.');
  if (book.some((b) => b.matched)) throw invalidState('Some book lines are already matched.');
  const sTotal = statement.reduce((s, l) => s.plus(D(l.amount)), ZERO);
  const bTotal = book.reduce((s, l) => s.plus(D(l.amount)), ZERO);
  if (opts.clearing) {
    // Book lines that went through the bank before the statements begin.
    const first = await tx.bankStatementLine.findFirst({ where: { accountId }, orderBy: { date: 'asc' }, select: { date: true } });
    if (!first) throw invalidState('Import a statement first.');
    if (book.some((b) => b.date >= first.date)) throw invalidState(`Only book lines dated before the first statement line (${isoDateOnly(first.date)}) can be marked as cleared.`);
  } else if (!sTotal.eq(bTotal)) {
    throw invalidState(`The statement lines come to ${sTotal.toFixed(2)} and the book lines to ${bTotal.toFixed(2)}. They must be equal.`);
  }
  const match = await tx.bankMatch.create({ data: { accountId, createdById: actorId } });
  if (statementLineIds.length) await tx.bankStatementLine.updateMany({ where: { id: { in: statementLineIds } }, data: { matchId: match.id } });
  if (journalLineIds.length) await tx.bankMatchJournalLine.createMany({ data: journalLineIds.map((journalLineId) => ({ journalLineId, matchId: match.id })) });
  return match;
}

booksBankRouter.post('/bank/match', async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(bankMatchSchema, req.body);
  await bankAccount(prisma, input.accountId);
  const match = await prisma.$transaction((tx) => createMatch(tx, input.accountId, input.statementLineIds, input.journalLineIds, ctx.profileId));
  created(res, { id: match.id });
});

/** Book lines that went through the bank before the first imported statement. */
booksBankRouter.post('/bank/clear', async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(z.object({ accountId: uuid, journalLineIds: z.array(uuid).min(1).max(500) }), req.body);
  await bankAccount(prisma, input.accountId);
  await prisma.$transaction(async (tx) => {
    await createMatch(tx, input.accountId, [], input.journalLineIds, ctx.profileId, { clearing: true });
    await recordAudit(tx, actorFrom(req), {
      action: 'bank.cleared_before_statements',
      entityType: 'ledger_account',
      entityId: input.accountId,
      summary: `${input.journalLineIds.length} book lines marked as cleared before the first statement`,
    });
  });
  ok(res, { cleared: input.journalLineIds.length });
});

booksBankRouter.post('/bank/accept', async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(bankAcceptSchema, req.body);
  await bankAccount(prisma, input.accountId);
  await prisma.$transaction(async (tx) => {
    for (const p of input.pairs) await createMatch(tx, input.accountId, [p.statementLineId], [p.journalLineId], ctx.profileId);
  });
  ok(res, { matched: input.pairs.length });
});

booksBankRouter.delete('/bank/matches/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const match = await tx.bankMatch.findUnique({
      where: { id },
      include: { statementLines: { select: { date: true } }, journalLines: { include: { journalLine: { include: { entry: { select: { date: true } } } } } } },
    });
    if (!match) throw notFound('The match');
    const locked = await lockedTo(tx, match.accountId);
    const dates = [...match.statementLines.map((l) => isoDateOnly(l.date)), ...match.journalLines.map((j) => isoDateOnly(j.journalLine.entry.date))];
    if (locked && dates.some((d) => d <= locked)) {
      throw invalidState(`This is part of the reconciliation finished on ${locked}. Reopen that reconciliation first.`);
    }
    await tx.bankStatementLine.updateMany({ where: { matchId: id }, data: { matchId: null } });
    await tx.bankMatch.delete({ where: { id } });
  });
  ok(res, { id });
});

/** Post a statement line the books don't have yet (a bank charge, interest), and match it. */
booksBankRouter.post('/bank/post', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(bankPostSchema, req.body);
  const result = await prisma.$transaction(async (tx) => {
    const line = await tx.bankStatementLine.findUnique({ where: { id: input.statementLineId }, include: { account: { select: { code: true, name: true } } } });
    if (!line) throw notFound('The statement line');
    if (line.matchId) throw invalidState('This statement line is already matched.');
    const other = await tx.ledgerAccount.findUnique({ where: { id: input.accountId }, select: { id: true, isPosting: true, isActive: true, systemKey: true } });
    if (!other || !other.isPosting || !other.isActive) throw new AppError('VALIDATION_FAILED', 'Choose an active posting account.', { accountId: 'Choose an account.' });
    if (other.id === line.accountId) throw new AppError('VALIDATION_FAILED', 'Choose the other side, not the bank account itself.', { accountId: 'Choose another account.' });
    const amount = D(line.amount);
    const moneyIn = amount.gt(0);
    const entry = await postToLedger(tx, {
      source: 'bank',
      sourceType: 'bank_statement_line',
      sourceId: line.id,
      date: line.date,
      currency: LEDGER_BASE_CURRENCY,
      actorId: ctx.profileId,
      memo: input.memo,
      reference: line.reference,
      lines: [
        { account: { id: line.accountId }, [moneyIn ? 'debit' : 'credit']: amount.abs(), description: line.description, branchId: input.branchId ?? null },
        { account: { id: other.id }, [moneyIn ? 'credit' : 'debit']: amount.abs(), description: line.description, branchId: input.branchId ?? null },
      ],
    });
    if (!entry || entry.status !== 'posted') throw invalidState('This line is dated before the books start, so it can’t be posted.');
    const bankLine = await tx.journalLine.findFirst({ where: { entryId: entry.id, accountId: line.accountId }, select: { id: true } });
    await createMatch(tx, line.accountId, [line.id], [bankLine!.id], ctx.profileId);
    await recordAudit(tx, actorFrom(req), {
      action: 'bank.line_posted',
      entityType: 'journal_entry',
      entityId: entry.id,
      summary: `Statement line ${line.description} (${amount.toFixed(2)}) posted to the books as ${entry.number}`,
    });
    return { entryId: entry.id, number: entry.number };
  });
  created(res, result);
});

// ── Reconciliation ────────────────────────────────────────────────────────────

async function reconciliations(db: Db, accountId: string): Promise<BankReconciliationDto[]> {
  const rows = await db.bankReconciliation.findMany({ where: { accountId }, orderBy: [{ date: 'desc' }, { doneAt: 'desc' }], take: 36 });
  const users = await db.userProfile.findMany({ where: { id: { in: rows.map((r) => r.doneById) } }, select: { id: true, fullName: true } });
  const name = new Map(users.map((u) => [u.id, u.fullName]));
  return rows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    date: isoDateOnly(r.date),
    statementBalance: decimalString(r.statementBalance),
    bookBalance: decimalString(r.bookBalance),
    unpresented: decimalString(r.unpresented),
    uncleared: decimalString(r.uncleared),
    doneAt: iso(r.doneAt),
    doneBy: name.get(r.doneById) ?? null,
    reopenedAt: optionalIso(r.reopenedAt),
    reopenReason: r.reopenReason,
  }));
}

/** The reconciliation as at a date: what is in one record and not yet in the other. */
export async function reconciliationAt(db: Db, accountId: string, date: string, statementBalance?: string | null): Promise<BankReconciliationPreviewDto> {
  const at = dateFromIso(date);
  const [books, statement, balance] = await Promise.all([
    db.$queryRaw<(BookRow & { cleared: boolean })[]>`
      SELECT l."id", e."id" AS "entryId", e."number", e."date", e."memo", e."reference",
        l."debit" - l."credit" AS amount, m."matchId", e."reversesId", NULL::uuid AS "reversedById",
        (m."matchId" IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM bank_statement_lines s WHERE s."matchId" = m."matchId" AND s."date" > ${date}::date
        )) AS cleared
      FROM journal_lines l
      JOIN journal_entries e ON e."id" = l."entryId"
      LEFT JOIN bank_match_journal_lines m ON m."journalLineId" = l."id"
      WHERE e."status" = 'posted' AND l."accountId" = ${accountId}::uuid AND e."date" <= ${date}::date
      ORDER BY e."date", e."number"`,
    db.$queryRaw<(StatementRow & { cleared: boolean })[]>`
      SELECT s."id", s."date", s."description", s."reference", s."amount", s."balance", s."matchId",
        (s."matchId" IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM bank_match_journal_lines m JOIN journal_lines l ON l."id" = m."journalLineId"
          JOIN journal_entries e ON e."id" = l."entryId"
          WHERE m."matchId" = s."matchId" AND e."date" > ${date}::date
        )) AS cleared
      FROM bank_statement_lines s
      WHERE s."accountId" = ${accountId}::uuid AND s."date" <= ${date}::date
      ORDER BY s."date"`,
    db.bankStatementLine.findFirst({ where: { accountId, date: { lte: at }, balance: { not: null } }, orderBy: [{ date: 'desc' }, { id: 'desc' }], select: { balance: true } }),
  ]);
  const bookBalance = books.reduce((s, b) => s.plus(D(b.amount)), ZERO);
  const unpresented = books.filter((b) => !b.cleared);
  const uncleared = statement.filter((s) => !s.cleared);
  const unpresentedTotal = unpresented.reduce((s, b) => s.plus(D(b.amount)), ZERO);
  const unclearedTotal = uncleared.reduce((s, b) => s.plus(D(b.amount)), ZERO);
  const stated = statementBalance ?? (balance?.balance ? decimalString(balance.balance) : null);
  const adjusted = stated === null ? null : D(stated).minus(unclearedTotal).plus(unpresentedTotal);
  const done = (await reconciliations(db, accountId)).find((r) => r.date === date && !r.reopenedAt) ?? null;
  return {
    accountId,
    date,
    statementBalance: stated,
    bookBalance: decimalString(bookBalance),
    unpresented: unpresented.map((b) => bookDto(b, false)),
    unpresentedTotal: decimalString(unpresentedTotal),
    uncleared: uncleared.map((s) => statementDto(s, false)),
    unclearedTotal: decimalString(unclearedTotal),
    adjustedBalance: adjusted ? decimalString(adjusted) : null,
    difference: adjusted ? decimalString(bookBalance.minus(adjusted)) : null,
    done,
  };
}

const previewQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), statementBalance: signedMoneyString('Statement balance').optional() });

booksBankRouter.get('/bank/:accountId/reconciliation', async (req, res) => {
  const account = await bankAccount(prisma, parse(uuid, req.params.accountId));
  const q = parse(previewQuery, req.query);
  ok(res, await reconciliationAt(prisma, account.id, q.date ?? today(), q.statementBalance ?? null));
});

booksBankRouter.post('/bank/reconcile', async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(bankReconcileSchema, req.body);
  const account = await bankAccount(prisma, input.accountId);
  if (input.date > today()) throw invalidState('A reconciliation can’t be dated in the future.');
  const rec = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ledger_accounts WHERE id = ${account.id}::uuid FOR UPDATE`;
    const p = await reconciliationAt(tx, account.id, input.date, input.statementBalance);
    if (p.done) throw invalidState(`This account is already reconciled at ${input.date}.`);
    if (!D(p.difference).isZero()) throw invalidState(`The books and the bank differ by ${p.difference}. Match or post the remaining lines first.`);
    const row = await tx.bankReconciliation.create({
      data: {
        accountId: account.id,
        date: dateFromIso(input.date),
        statementBalance: D(input.statementBalance),
        bookBalance: D(p.bookBalance),
        unpresented: D(p.unpresentedTotal),
        uncleared: D(p.unclearedTotal),
        doneById: ctx.profileId,
      },
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'bank.reconciled',
      entityType: 'ledger_account',
      entityId: account.id,
      summary: `${account.code} ${account.name} reconciled at ${input.date}: statement ${D(input.statementBalance).toFixed(2)}, books ${p.bookBalance}`,
    });
    return row;
  });
  created(res, { id: rec.id });
});

booksBankRouter.post('/bank/reconciliations/:id/reopen', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const { reason } = parse(voidReasonSchema, req.body);
  await prisma.$transaction(async (tx) => {
    const rec = await tx.bankReconciliation.findUnique({ where: { id } });
    if (!rec) throw notFound('The reconciliation');
    if (rec.reopenedAt) throw invalidState('This reconciliation is already reopened.');
    const later = await tx.bankReconciliation.findFirst({ where: { accountId: rec.accountId, reopenedAt: null, date: { gt: rec.date } } });
    if (later) throw invalidState(`Reopen the later reconciliation (${isoDateOnly(later.date)}) first.`);
    await tx.bankReconciliation.update({ where: { id }, data: { reopenedAt: new Date(), reopenedById: ctx.profileId, reopenReason: reason } });
    await recordAudit(tx, actorFrom(req), {
      action: 'bank.reconciliation_reopened',
      entityType: 'ledger_account',
      entityId: rec.accountId,
      summary: `Reconciliation at ${isoDateOnly(rec.date)} reopened: ${reason}`,
    });
  });
  ok(res, { id });
});

booksBankRouter.get('/bank/reconciliations/:id/pdf', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const rec = await prisma.bankReconciliation.findUnique({ where: { id }, include: { account: { select: { code: true, name: true } } } });
  if (!rec) throw notFound('The reconciliation');
  const date = isoDateOnly(rec.date);
  const p = await reconciliationAt(prisma, rec.accountId, date, decimalString(rec.statementBalance));
  const title = `Bank reconciliation: ${rec.account.code} ${rec.account.name}`;
  const printable: LedgerPrintable = {
    title,
    subtitle: `As at ${longDate(date)}${rec.reopenedAt ? ' (reopened since)' : ''}`,
    meta: [['Account', `${rec.account.code} ${rec.account.name}`], ['As at', longDate(date)], ['Currency', 'GHS']],
    columns: [
      { label: 'Date', align: 'left', weight: 1.4 },
      { label: 'Number', align: 'left', weight: 1.6 },
      { label: 'Details', align: 'left', weight: 5 },
      { label: 'Amount', align: 'right', weight: 2 },
    ],
    rows: [
      { cells: ['', '', 'Balance per bank statement', printAmount(decimalString(rec.statementBalance))], style: 'subtotal' },
      { cells: ['', '', 'Less: in the bank, not yet in the books', ''], style: 'heading' },
      ...p.uncleared.map((s) => ({ cells: [s.date, s.reference ?? '', s.description, printAmount(D(s.amount).neg().toFixed(2))], style: 'detail' as const })),
      { cells: ['', '', 'Add: in the books, not yet through the bank', ''], style: 'heading' },
      ...p.unpresented.map((b) => ({ cells: [b.date, b.number, b.memo, printAmount(b.amount)], style: 'detail' as const })),
      { cells: ['', '', 'Balance per books', printAmount(p.adjustedBalance)], style: 'total' },
      { cells: ['', '', 'General Ledger balance', printAmount(p.bookBalance)], style: 'muted' },
    ],
    notes: [
      `Reconciled ${new Date(rec.doneAt).toISOString().slice(0, 10)}. Money in is positive, money out in brackets.`,
      ...(rec.reopenedAt ? [`Reopened ${rec.reopenedAt.toISOString().slice(0, 10)}: ${rec.reopenReason ?? ''}. The lines shown are as they stand today.`] : []),
    ],
  };
  const pdf = await renderLedgerPdf(printable, await pdfCompany(title));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Bank-reconciliation-${rec.account.code}-${date}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});

/** Petty cash has no statement: count it, post any difference, and record it as reconciled. */
booksBankRouter.post('/bank/cash-count', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(cashCountSchema, req.body);
  const account = await bankAccount(prisma, input.accountId);
  if (input.date > today()) throw invalidState('A cash count can’t be dated in the future.');
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ledger_accounts WHERE id = ${account.id}::uuid FOR UPDATE`;
    const rows = await tx.$queryRaw<{ amount: Prisma.Decimal | null }[]>`
      SELECT SUM(l."debit" - l."credit") AS amount FROM journal_lines l JOIN journal_entries e ON e."id" = l."entryId"
      WHERE e."status" = 'posted' AND l."accountId" = ${account.id}::uuid AND e."date" <= ${input.date}::date`;
    const book = D(rows[0]?.amount);
    const counted = D(input.counted);
    const diff = counted.minus(book);
    let entry: { id: string; number: string } | null = null;
    if (!diff.isZero()) {
      const over = diff.gt(0);
      const posted = await postToLedger(tx, {
        source: 'bank',
        sourceType: 'cash_count',
        sourceId: randomUUID(),
        date: dateFromIso(input.date),
        currency: LEDGER_BASE_CURRENCY,
        actorId: ctx.profileId,
        memo: `Cash count of ${account.name}: ${over ? 'over' : 'short'} by ${diff.abs().toFixed(2)} (${input.reason})`,
        lines: [
          { account: { id: account.id }, [over ? 'debit' : 'credit']: diff.abs() },
          { account: 'cash_differences', [over ? 'credit' : 'debit']: diff.abs(), description: input.reason },
        ],
      });
      if (!posted || posted.status !== 'posted') throw invalidState('The count is dated before the books start.');
      if (posted.date.getTime() !== dateFromIso(input.date).getTime()) {
        throw invalidState('The books are locked on that date. Count on a date after the lock date.');
      }
      entry = { id: posted.id, number: posted.number };
    }
    await tx.bankReconciliation.create({
      data: { accountId: account.id, date: dateFromIso(input.date), statementBalance: counted, bookBalance: counted, unpresented: ZERO, uncleared: ZERO, doneById: ctx.profileId },
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'bank.cash_counted',
      entityType: 'ledger_account',
      entityId: account.id,
      summary: `${account.name} counted at ${counted.toFixed(2)} on ${input.date}; books showed ${book.toFixed(2)}`,
    });
    return { difference: decimalString(diff), entryId: entry?.id ?? null, number: entry?.number ?? null };
  });
  created(res, result);
});
