import { Router, type Response } from 'express';
import { Prisma } from '@prisma/client';
import {
  DEBIT_NORMAL_TYPES,
  JOURNAL_SOURCE_LABELS,
  LEDGER_ACCOUNT_TYPE_LABELS,
  LEDGER_ACCOUNT_TYPES,
  LEDGER_BASE_CURRENCY,
  PAYMENT_METHODS,
  canUseLedger,
  defaultCashFlowClass,
  fxRateInputSchema,
  journalTemplateInputSchema,
  ledgerLockSchema,
  generalLedgerQuerySchema,
  journalInputSchema,
  journalListQuerySchema,
  journalReverseSchema,
  ledgerAccountInputSchema,
  ledgerAccountUpdateSchema,
  ledgerSettingsInputSchema,
  reclassifyExpensesSchema,
  resolveHeldSchema,
  trialBalanceQuerySchema,
  uuid,
  type CashFlowClass,
  type FxRateDto,
  type GeneralLedgerDto,
  type JournalTemplateDto,
  type JournalEntryDto,
  type LedgerAccountDto,
  type LedgerAccountType,
  type LedgerExceptionsDto,
  type LedgerGroup,
  type LedgerOptionDto,
  type LedgerPartiesDto,
  type LedgerSettingsDto,
  type LedgerSystemKey,
  type TrialBalanceDto,
} from '@tsm/shared';
import type { z } from 'zod';
import { getAuth } from '../middleware/auth';
import { AppError, invalidState, notFound, withFriendlyErrors } from '../lib/errors';
import { pageMeta, pageWindow } from '../lib/pagination';
import { prisma, type Db, type Tx } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { dateFromIso, decimalString, iso, isoDateOnly, optionalIso } from '../lib/serialize';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from '../services/audit';
import { nextDocumentNumber } from '../services/document-numbers';
import { accountingDate, categoryKey, convertLines, ledgerSettings, movedMemo, rateFor, reverseEntry } from '../services/ledger-posting';
import { pdfCompany } from '../services/pdf-company';
import { printAmount, renderLedgerPdf, type LedgerPrintable } from '../services/ledger-pdf';
import { longDate } from '../services/ledger-statements';
import { ledgerReportsRouter } from './ledger-reports';
import { booksAssetsRouter } from './books-assets';
import { booksBankRouter } from './books-bank';
import { booksExpenseCategoriesRouter } from './books-expense-categories';
import { booksPayablesRouter } from './books-payables';
import { booksPayrollRouter } from './books-payroll';

/**
 * The general ledger: chart of accounts, journals, general ledger, trial balance and the
 * exceptions the automatic postings could not settle.
 *
 * Only the Account Officer may use it. Administrators are refused even if they also hold
 * the Account Officer role, so the people who manage users and roles can't keep the books.
 */
export const ledgerRouter = Router();

export const LEDGER_ONLY_MESSAGE =
  "The books are kept by the Account Officer only. Administrators can't open them, even with the Account Officer role.";

ledgerRouter.use((req, _res, next) => {
  if (!canUseLedger(getAuth(req).permissions)) throw new AppError('FORBIDDEN', LEDGER_ONLY_MESSAGE);
  next();
});

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const ZERO = new Prisma.Decimal(0);
/** Cap on general ledger rows returned at once; narrow the dates to see the rest. */
const GL_ROW_LIMIT = 2000;

// ── Accounts ───────────────────────────────────────────────────────────────────

async function postedBalances(db: Db, where: Prisma.Sql = Prisma.empty) {
  const rows = await db.$queryRaw<{ accountId: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>`
    SELECT l."accountId", COALESCE(SUM(l."debit"), 0) AS debit, COALESCE(SUM(l."credit"), 0) AS credit
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    WHERE e."status" = 'posted' ${where}
    GROUP BY l."accountId"`;
  return new Map(rows.map((r) => [r.accountId, { debit: D(r.debit), credit: D(r.credit) }]));
}

function optionDto(a: { id: string; code: string; name: string; type: string; group: string; systemKey: string | null }): LedgerOptionDto {
  return {
    id: a.id,
    code: a.code,
    name: a.name,
    type: a.type as LedgerAccountType,
    group: a.group as LedgerGroup,
    systemKey: a.systemKey as LedgerSystemKey | null,
  };
}

ledgerRouter.get('/accounts', async (_req, res) => {
  const [accounts, balances, used] = await Promise.all([
    prisma.ledgerAccount.findMany({ orderBy: { code: 'asc' } }),
    postedBalances(prisma),
    prisma.journalLine.groupBy({ by: ['accountId'], _count: { _all: true } }),
  ]);
  const usedIds = new Set(used.map((u) => u.accountId));
  const dto: LedgerAccountDto[] = accounts.map((a) => {
    const b = balances.get(a.id);
    return {
      ...optionDto(a),
      isPosting: a.isPosting,
      isActive: a.isActive,
      systemKey: a.systemKey as LedgerSystemKey | null,
      description: a.description,
      cashFlowClass: a.cashFlowClass as CashFlowClass,
      balance: decimalString(b ? b.debit.minus(b.credit) : ZERO),
      hasEntries: usedIds.has(a.id),
    };
  });
  ok(res, dto);
});

/** Active posting accounts, for pickers. */
ledgerRouter.get('/accounts/options', async (_req, res) => {
  const rows = await prisma.ledgerAccount.findMany({ where: { isActive: true, isPosting: true }, orderBy: { code: 'asc' } });
  ok(res, rows.map(optionDto));
});

/** Names for the client or supplier on a Receivables or Payables line of a journal. */
ledgerRouter.get('/parties', async (_req, res) => {
  const [clients, suppliers] = await Promise.all([
    prisma.client.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 3000 }),
    prisma.supplier.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 3000 }),
  ]);
  const dto: LedgerPartiesDto = { clients, suppliers };
  ok(res, dto);
});

ledgerRouter.post('/accounts', async (req, res) => {
  const input = parse(ledgerAccountInputSchema, req.body);
  const row = await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        const account = await tx.ledgerAccount.create({
          data: {
            code: input.code,
            name: input.name,
            type: input.type,
            group: input.group,
            isPosting: input.isPosting,
            description: input.description ?? null,
            cashFlowClass: input.cashFlowClass ?? defaultCashFlowClass(input.group),
          },
        });
        await recordAudit(tx, actorFrom(req), {
          action: 'ledger.account_created',
          entityType: 'ledger_account',
          entityId: account.id,
          summary: `Account ${account.code} ${account.name} added to the chart of accounts`,
        });
        return account;
      }),
    { code: 'An account with this code already exists.' },
  );
  created(res, optionDto(row));
});

ledgerRouter.put('/accounts/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(ledgerAccountUpdateSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const before = await tx.ledgerAccount.findUnique({ where: { id } });
    if (!before) throw notFound('The account');
    if (!input.isActive && before.isActive) {
      if (before.systemKey) throw invalidState('The automatic postings use this account, so it stays active. You can rename it.');
      const balance = (await postedBalances(tx, Prisma.sql`AND l."accountId" = ${id}::uuid`)).get(id);
      if (balance && !balance.debit.eq(balance.credit)) {
        throw invalidState('This account still has a balance. Move it to another account with a journal first.');
      }
      const settings = await ledgerSettings(tx);
      if (settings && Object.values(settings.methodAccounts).includes(id)) {
        throw invalidState('A payment method pays into this account. Change it in Accounting settings first.');
      }
    }
    const account = await tx.ledgerAccount.update({
      where: { id },
      data: {
        name: input.name,
        description: input.description ?? null,
        isActive: input.isActive,
        ...(input.cashFlowClass ? { cashFlowClass: input.cashFlowClass } : {}),
      },
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.account_updated',
      entityType: 'ledger_account',
      entityId: id,
      summary: `Account ${account.code} updated${before.isActive !== account.isActive ? (account.isActive ? ' and reactivated' : ' and deactivated') : ''}`,
    });
    return account;
  });
  ok(res, optionDto(row));
});

// ── Journals ───────────────────────────────────────────────────────────────────

const entryInclude = {
  lines: {
    orderBy: { lineNo: 'asc' },
    include: {
      account: { select: { code: true, name: true } },
      branch: { select: { name: true } },
      client: { select: { name: true } },
      supplier: { select: { name: true } },
    },
  },
  createdBy: { select: { fullName: true } },
  reverses: { select: { id: true, number: true } },
  reversedBy: { select: { id: true, number: true } },
} satisfies Prisma.JournalEntryInclude;

type EntryRow = Prisma.JournalEntryGetPayload<{ include: typeof entryInclude }>;

/** Where each entry's originating record opens in the app. */
async function sourcePaths(db: Db, entries: { id: string; source: string; sourceId: string | null }[]) {
  const paths = new Map<string, string | null>();
  const expenseIds = entries.filter((e) => e.source === 'expense' && e.sourceId).map((e) => e.sourceId!);
  const movementIds = entries.filter((e) => e.source === 'stock' && e.sourceId).map((e) => e.sourceId!);
  const [expenses, movements] = await Promise.all([
    expenseIds.length ? db.expense.findMany({ where: { id: { in: expenseIds } }, select: { id: true, kind: true } }) : [],
    movementIds.length
      ? db.stockMovement.findMany({ where: { id: { in: movementIds } }, select: { id: true, sourceType: true, sourceId: true } })
      : [],
  ]);
  const receiptIds = movements.filter((m) => m.sourceType === 'goods_receipt' && m.sourceId).map((m) => m.sourceId!);
  const receipts = receiptIds.length
    ? await db.goodsReceipt.findMany({ where: { id: { in: receiptIds } }, select: { id: true, purchaseId: true } })
    : [];
  const kind = new Map(expenses.map((e) => [e.id, e.kind.replace('_', '-')]));
  const movement = new Map(movements.map((m) => [m.id, m]));
  const purchaseOf = new Map(receipts.map((r) => [r.id, r.purchaseId]));
  for (const e of entries) {
    let path: string | null = null;
    if (e.sourceId) {
      if (e.source === 'sale') path = `/sales?open=${e.sourceId}`;
      else if (e.source === 'payment') path = `/payments?open=${e.sourceId}`;
      else if (e.source === 'expense') path = kind.has(e.sourceId) ? `/expenses/${kind.get(e.sourceId)}?open=${e.sourceId}` : null;
      else if (e.source === 'stock') {
        const m = movement.get(e.sourceId);
        if (m?.sourceType === 'sale') path = `/sales?open=${m.sourceId}`;
        else if (m?.sourceType === 'waybill') path = `/waybills?open=${m.sourceId}`;
        else if (m?.sourceType === 'goods_receipt' && m.sourceId && purchaseOf.has(m.sourceId)) path = `/purchases?open=${purchaseOf.get(m.sourceId)}`;
        else if (m?.sourceType === 'stock_transfer') path = `/transfers?open=${m.sourceId}`;
        else if (m) path = '/stock';
      }
    }
    paths.set(e.id, path);
  }
  return paths;
}

function toDto(e: EntryRow, sourcePath: string | null): JournalEntryDto {
  const total = e.lines.reduce((s, l) => s.plus(l.debit), ZERO);
  const txnTotal = e.lines.reduce((s, l) => s.plus(l.txnDebit), ZERO);
  const manual = e.source === 'manual' || e.source === 'opening_balance';
  return {
    id: e.id,
    number: e.number,
    date: isoDateOnly(e.date),
    memo: e.memo,
    reference: e.reference,
    source: e.source,
    sourceType: e.sourceType,
    sourceId: e.sourceId,
    sourcePath,
    status: e.status,
    heldReason: e.heldReason,
    currency: e.currency,
    exchangeRate: decimalString(e.exchangeRate, 6),
    total: decimalString(e.status === 'held' ? txnTotal : total),
    lines: e.lines.map((l) => ({
      id: l.id,
      accountId: l.accountId,
      accountCode: l.account.code,
      accountName: l.account.name,
      debit: decimalString(l.debit),
      credit: decimalString(l.credit),
      txnDebit: decimalString(l.txnDebit),
      txnCredit: decimalString(l.txnCredit),
      description: l.description,
      branchId: l.branchId,
      branchName: l.branch?.name ?? null,
      clientId: l.clientId,
      clientName: l.client?.name ?? null,
      supplierId: l.supplierId,
      supplierName: l.supplier?.name ?? null,
    })),
    createdBy: e.createdBy?.fullName ?? null,
    createdAt: iso(e.createdAt),
    postedAt: optionalIso(e.postedAt),
    reverses: e.reverses,
    reversedBy: e.reversedBy,
    can: {
      edit: manual && e.status === 'draft',
      post: manual && e.status === 'draft',
      delete: manual && e.status === 'draft',
      reverse: e.status === 'posted' && !e.reversedBy && e.source !== 'reversal',
      resolve: e.status === 'held',
    },
  };
}

async function loadEntry(db: Db, id: string) {
  const row = await db.journalEntry.findUnique({ where: { id }, include: entryInclude });
  if (!row) throw notFound('The journal entry');
  return row;
}

async function entryDto(db: Db, id: string) {
  const row = await loadEntry(db, id);
  return toDto(row, (await sourcePaths(db, [row])).get(row.id) ?? null);
}

ledgerRouter.get('/journals', async (req, res) => {
  const q = parse(journalListQuerySchema, req.query);
  const and: Prisma.JournalEntryWhereInput[] = [];
  if (q.source) and.push({ source: q.source });
  if (q.status) and.push({ status: q.status });
  if (q.accountId) and.push({ lines: { some: { accountId: q.accountId } } });
  if (q.dateFrom) and.push({ date: { gte: dateFromIso(q.dateFrom) } });
  if (q.dateTo) and.push({ date: { lte: dateFromIso(q.dateTo) } });
  if (q.q) {
    and.push({
      OR: [
        { number: { contains: q.q, mode: 'insensitive' } },
        { memo: { contains: q.q, mode: 'insensitive' } },
        { reference: { contains: q.q, mode: 'insensitive' } },
      ],
    });
  }
  const where: Prisma.JournalEntryWhereInput = and.length ? { AND: and } : {};
  const [rows, total] = await Promise.all([
    prisma.journalEntry.findMany({
      where,
      include: entryInclude,
      orderBy: [{ date: q.sort === 'date:asc' ? 'asc' : 'desc' }, { number: q.sort === 'date:asc' ? 'asc' : 'desc' }],
      ...pageWindow(q),
    }),
    prisma.journalEntry.count({ where }),
  ]);
  const paths = await sourcePaths(prisma, rows);
  ok(res, rows.map((r) => toDto(r, paths.get(r.id) ?? null)), pageMeta(q, total));
});

ledgerRouter.get('/journals/:id', async (req, res) => {
  ok(res, await entryDto(prisma, parse(uuid, req.params.id)));
});

ledgerRouter.get('/journals/:id/pdf', async (req, res) => {
  const e = await entryDto(prisma, parse(uuid, req.params.id));
  const foreign = e.currency !== LEDGER_BASE_CURRENCY;
  const debit = e.lines.reduce((s, l) => s.plus(l.debit), ZERO);
  const credit = e.lines.reduce((s, l) => s.plus(l.credit), ZERO);
  await sendPdf(
    res,
    {
      title: `Journal ${e.number}`,
      subtitle: e.memo,
      meta: [
        ['Date', longDate(e.date)],
        ['Status', e.status === 'posted' ? (e.reversedBy ? `Posted, reversed by ${e.reversedBy.number}` : 'Posted') : e.status === 'held' ? 'Held' : 'Draft'],
        ['Source', JOURNAL_SOURCE_LABELS[e.source]],
        ...(e.reference ? ([['Reference', e.reference]] as [string, string][]) : []),
        ...(foreign ? ([['Rate', `${e.currency} 1 = GHS ${e.exchangeRate}`]] as [string, string][]) : []),
        ['Prepared by', e.createdBy ?? 'The system'],
      ],
      columns: [
        { label: 'Account', align: 'left', weight: 2.6 },
        { label: 'Details', align: 'left', weight: 2.6 },
        { label: 'Debit', align: 'right', weight: 1.2 },
        { label: 'Credit', align: 'right', weight: 1.2 },
      ],
      rows: [
        ...e.lines.map((l) => ({
          cells: [
            `${l.accountCode} ${l.accountName}`,
            [l.description, l.clientName, l.supplierName, l.branchName].filter(Boolean).join(' · '),
            Number(l.debit) ? printAmount(l.debit) : '',
            Number(l.credit) ? printAmount(l.credit) : '',
          ],
          style: 'line' as const,
        })),
        { cells: ['Total', '', printAmount(debit.toFixed(2)), printAmount(credit.toFixed(2))], style: 'total' },
      ],
      notes: [
        ...(e.reverses ? [`This entry reverses ${e.reverses.number}.`] : []),
        ...(e.status !== 'posted' ? ['This entry is not posted, so it is not in the books.'] : []),
      ],
    },
    e.number,
  );
});

/** Refuses a date on or before the lock date, saying how to get past it. */
function assertOpen(lockedUntil: Date | null | undefined, date: string) {
  if (lockedUntil && date <= isoDateOnly(lockedUntil)) {
    const message = `The books are locked up to ${longDate(isoDateOnly(lockedUntil))}. Date it after that, or move the lock date in Settings.`;
    throw new AppError('VALIDATION_FAILED', message, { date: message });
  }
}

/** Check a manual journal against the books and turn it into lines. */
async function manualLines(tx: Tx, input: z.output<typeof journalInputSchema>) {
  const settings = await ledgerSettings(tx);
  if (!settings) throw invalidState('The books have not been set up yet.');
  const start = isoDateOnly(settings.booksStartDate);
  if (input.openingBalance && input.date !== start) {
    throw new AppError('VALIDATION_FAILED', `Opening balances are dated the books start date, ${start}.`, { date: `Use ${start}.` });
  }
  if (!input.openingBalance && input.date < start) {
    const message = `The books start on ${start}. Earlier amounts belong in the opening balances.`;
    throw new AppError('VALIDATION_FAILED', message, { date: message });
  }
  assertOpen(settings.lockedUntil, input.date);
  const ids = [...new Set(input.lines.map((l) => l.accountId))];
  const accounts = await tx.ledgerAccount.findMany({ where: { id: { in: ids } } });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  input.lines.forEach((l, i) => {
    const account = byId.get(l.accountId);
    const field = `lines.${i}.accountId`;
    if (!account) throw new AppError('VALIDATION_FAILED', 'Choose an account.', { [field]: 'Choose an account.' });
    if (!account.isPosting) {
      throw new AppError('VALIDATION_FAILED', `${account.code} ${account.name} is a heading. Choose an account under it.`, {
        [field]: 'This is a heading.',
      });
    }
    if (!account.isActive) {
      throw new AppError('VALIDATION_FAILED', `${account.code} ${account.name} is inactive.`, { [field]: 'This account is inactive.' });
    }
  });
  return input.lines.map((l, i) => {
    const debit = D(l.debit ?? 0).toDecimalPlaces(2);
    const credit = D(l.credit ?? 0).toDecimalPlaces(2);
    return {
      lineNo: i + 1,
      accountId: l.accountId,
      debit,
      credit,
      txnDebit: debit,
      txnCredit: credit,
      description: l.description ?? null,
      branchId: l.branchId ?? null,
      clientId: l.clientId ?? null,
      supplierId: l.supplierId ?? null,
    };
  });
}

ledgerRouter.post('/journals', async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(journalInputSchema, req.body);
  const id = await prisma.$transaction(async (tx) => {
    const lines = await manualLines(tx, input);
    const entry = await tx.journalEntry.create({
      data: {
        number: await nextDocumentNumber(tx, 'journal', { date: dateFromIso(input.date) }),
        date: dateFromIso(input.date),
        memo: input.memo,
        reference: input.reference ?? null,
        source: input.openingBalance ? 'opening_balance' : 'manual',
        status: 'draft',
        currency: LEDGER_BASE_CURRENCY,
        createdById: ctx.profileId,
        lines: { create: lines },
      },
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.journal_drafted',
      entityType: 'journal_entry',
      entityId: entry.id,
      summary: `Journal ${entry.number} drafted: ${entry.memo}`,
    });
    return entry.id;
  });
  created(res, await entryDto(prisma, id));
});

async function draftOnly(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM journal_entries WHERE id = ${id}::uuid FOR UPDATE`;
  const entry = await loadEntry(tx, id);
  if (entry.status !== 'draft' || (entry.source !== 'manual' && entry.source !== 'opening_balance')) {
    throw invalidState('Only a draft journal can be changed. Reverse a posted one instead.');
  }
  return entry;
}

ledgerRouter.put('/journals/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(journalInputSchema, req.body);
  await prisma.$transaction(async (tx) => {
    const before = await draftOnly(tx, id);
    const lines = await manualLines(tx, input);
    await tx.journalLine.deleteMany({ where: { entryId: id } });
    await tx.journalEntry.update({
      where: { id },
      data: {
        date: dateFromIso(input.date),
        memo: input.memo,
        reference: input.reference ?? null,
        source: input.openingBalance ? 'opening_balance' : 'manual',
        lines: { create: lines },
      },
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.journal_updated',
      entityType: 'journal_entry',
      entityId: id,
      summary: `Journal ${before.number} updated`,
    });
  });
  ok(res, await entryDto(prisma, id));
});

ledgerRouter.delete('/journals/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const before = await draftOnly(tx, id);
    await tx.journalEntry.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.journal_deleted',
      entityType: 'journal_entry',
      entityId: id,
      summary: `Draft journal ${before.number} deleted`,
    });
  });
  res.status(204).end();
});

ledgerRouter.post('/journals/:id/post', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const before = await draftOnly(tx, id);
    // Check it again against the books as they are now (accounts can change while it waits).
    await manualLines(tx, {
      date: isoDateOnly(before.date),
      memo: before.memo,
      reference: before.reference,
      openingBalance: before.source === 'opening_balance',
      lines: before.lines.map((l) => ({
        accountId: l.accountId,
        debit: l.debit.isZero() ? null : l.debit.toFixed(2),
        credit: l.credit.isZero() ? null : l.credit.toFixed(2),
      })),
    });
    const debit = before.lines.reduce((s, l) => s.plus(l.debit), ZERO);
    const credit = before.lines.reduce((s, l) => s.plus(l.credit), ZERO);
    if (!debit.eq(credit) || debit.isZero()) throw invalidState('This journal does not balance, so it cannot be posted.');
    await tx.journalEntry.update({ where: { id }, data: { status: 'posted', postedAt: new Date(), postedById: ctx.profileId } });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.journal_posted',
      entityType: 'journal_entry',
      entityId: id,
      summary: `Journal ${before.number} posted: ${before.memo} (GHS ${debit.toFixed(2)})`,
    });
  });
  ok(res, await entryDto(prisma, id));
});

ledgerRouter.post('/journals/:id/reverse', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const input = parse(journalReverseSchema, req.body);
  const reversalId = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM journal_entries WHERE id = ${id}::uuid FOR UPDATE`;
    const entry = await tx.journalEntry.findUnique({ where: { id }, include: { lines: true, reversedBy: { select: { id: true } } } });
    if (!entry) throw notFound('The journal entry');
    if (entry.status !== 'posted') throw invalidState('Only a posted entry can be reversed.');
    if (entry.source === 'reversal') throw invalidState('This entry is itself a reversal. Post a new journal instead.');
    if (entry.reversedBy) throw invalidState('This entry has already been reversed.');
    const date = dateFromIso(input.date);
    if (date < entry.date) {
      throw new AppError('VALIDATION_FAILED', 'A reversal cannot be dated before the entry it reverses.', { date: 'Too early.' });
    }
    assertOpen((await ledgerSettings(tx))?.lockedUntil, input.date);
    const reversal = await reverseEntry(tx, entry, { date, reason: input.reason, actorId: ctx.profileId });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.journal_reversed',
      entityType: 'journal_entry',
      entityId: id,
      summary: `Journal ${entry.number} reversed by ${reversal!.number}: ${input.reason}`,
    });
    return reversal!.id;
  });
  ok(res, await entryDto(prisma, reversalId));
});

/** Post a held entry once what it waited for exists: an exchange rate, or a unit cost. */
ledgerRouter.post('/journals/:id/resolve', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const input = parse(resolveHeldSchema, req.body);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM journal_entries WHERE id = ${id}::uuid FOR UPDATE`;
    const entry = await loadEntry(tx, id);
    if (entry.status !== 'held') throw invalidState('This entry is not waiting for anything.');
    let lines = entry.lines.map((l) => ({ id: l.id, txnDebit: D(l.txnDebit), txnCredit: D(l.txnCredit), quantity: l.quantity }));
    if (entry.heldReason === 'missing_cost') {
      if (!input.unitCost || D(input.unitCost).lte(0)) {
        throw new AppError('VALIDATION_FAILED', 'Enter the cost of one unit.', { unitCost: 'Enter the cost of one unit.' });
      }
      const unit = D(input.unitCost);
      // Each line holds the quantity, negative on the credit side.
      lines = lines.map((l) => {
        const q = D(l.quantity ?? 0);
        const value = q.abs().mul(unit).toDecimalPlaces(2);
        return { ...l, txnDebit: q.gt(0) ? value : ZERO, txnCredit: q.lt(0) ? value : ZERO };
      });
    }
    const rate = await rateFor(tx, entry.currency, entry.date);
    if (!rate) {
      throw invalidState(`There is no ${entry.currency} rate for ${isoDateOnly(entry.date)} yet. Add it under Exchange rates, then try again.`);
    }
    const converted = convertLines(lines, rate);
    for (const l of converted) {
      await tx.journalLine.update({
        where: { id: l.id },
        data: { txnDebit: l.txnDebit, txnCredit: l.txnCredit, debit: l.debit, credit: l.credit },
      });
    }
    // Lines that came to nothing carry no meaning in a posted entry.
    await tx.journalLine.deleteMany({ where: { entryId: id, debit: 0, credit: 0 } });
    // A held entry from a period locked since goes in on the first open day.
    const posting = accountingDate(entry.date, (await ledgerSettings(tx))?.lockedUntil);
    await tx.journalEntry.update({
      where: { id },
      data: {
        status: 'posted',
        heldReason: null,
        exchangeRate: rate,
        postedAt: new Date(),
        postedById: ctx.profileId,
        ...(posting.moved ? { date: posting.date, memo: movedMemo(entry.memo, entry.date).slice(0, 300) } : {}),
      },
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.held_resolved',
      entityType: 'journal_entry',
      entityId: id,
      summary: `Held entry ${entry.number} posted${input.unitCost ? ` at a unit cost of ${input.unitCost}` : ` at ${rate.toFixed(6)}`}`,
    });
  });
  ok(res, await entryDto(prisma, id));
});

// ── Reports ────────────────────────────────────────────────────────────────────

const dateBetween = (from?: string, to?: string) =>
  Prisma.sql`${from ? Prisma.sql`AND e."date" >= ${dateFromIso(from)}` : Prisma.empty} ${to ? Prisma.sql`AND e."date" <= ${dateFromIso(to)}` : Prisma.empty}`;

async function generalLedger(q: z.output<typeof generalLedgerQuerySchema>): Promise<GeneralLedgerDto> {
  const account = await prisma.ledgerAccount.findUnique({ where: { id: q.accountId } });
  if (!account) throw notFound('The account');
  const scope = Prisma.sql`
    ${q.branchId ? Prisma.sql`AND l."branchId" = ${q.branchId}::uuid` : Prisma.empty}
    ${q.clientId ? Prisma.sql`AND l."clientId" = ${q.clientId}::uuid` : Prisma.empty}
    ${q.supplierId ? Prisma.sql`AND l."supplierId" = ${q.supplierId}::uuid` : Prisma.empty}`;
  const [openingRow] = q.dateFrom
    ? await prisma.$queryRaw<{ balance: Prisma.Decimal | null }[]>`
        SELECT SUM(l."debit" - l."credit") AS balance
        FROM journal_lines l JOIN journal_entries e ON e."id" = l."entryId"
        WHERE e."status" = 'posted' AND l."accountId" = ${q.accountId}::uuid AND e."date" < ${dateFromIso(q.dateFrom)} ${scope}`
    : [{ balance: ZERO }];
  const rows = await prisma.$queryRaw<
    {
      entryId: string; number: string; date: Date; memo: string; source: string; sourceId: string | null;
      description: string | null; debit: Prisma.Decimal; credit: Prisma.Decimal;
      clientName: string | null; supplierName: string | null;
    }[]
  >`
    SELECT e."id" AS "entryId", e."number", e."date", e."memo", e."source", e."sourceId",
           l."description", l."debit", l."credit", c."name" AS "clientName", s."name" AS "supplierName"
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    LEFT JOIN clients c ON c."id" = l."clientId"
    LEFT JOIN suppliers s ON s."id" = l."supplierId"
    WHERE e."status" = 'posted' AND l."accountId" = ${q.accountId}::uuid ${dateBetween(q.dateFrom, q.dateTo)} ${scope}
    ORDER BY e."date", e."number", l."lineNo"
    LIMIT ${GL_ROW_LIMIT + 1}`;
  const truncated = rows.length > GL_ROW_LIMIT;
  const shown = rows.slice(0, GL_ROW_LIMIT);
  const paths = await sourcePaths(prisma, shown.map((r) => ({ id: r.entryId, source: r.source, sourceId: r.sourceId })));
  const opening = D(openingRow?.balance);
  let running = opening;
  let totalDebit = ZERO;
  let totalCredit = ZERO;
  const dto: GeneralLedgerDto = {
    account: optionDto(account),
    dateFrom: q.dateFrom ?? null,
    dateTo: q.dateTo ?? null,
    opening: decimalString(opening),
    rows: shown.map((r) => {
      running = running.plus(r.debit).minus(r.credit);
      totalDebit = totalDebit.plus(r.debit);
      totalCredit = totalCredit.plus(r.credit);
      return {
        entryId: r.entryId,
        number: r.number,
        date: isoDateOnly(r.date),
        memo: r.memo,
        description: r.description,
        source: r.source as GeneralLedgerDto['rows'][number]['source'],
        sourcePath: paths.get(r.entryId) ?? null,
        counterparty: r.clientName ?? r.supplierName,
        debit: decimalString(r.debit),
        credit: decimalString(r.credit),
        balance: decimalString(running),
      };
    }),
    totalDebit: decimalString(totalDebit),
    totalCredit: decimalString(totalCredit),
    closing: decimalString(running),
    truncated,
  };
  return dto;
}

ledgerRouter.get('/general-ledger', async (req, res) => {
  ok(res, await generalLedger(parse(generalLedgerQuerySchema, req.query)));
});

const periodText = (from: string | null | undefined, to: string | null | undefined) =>
  from ? `${longDate(from)} to ${longDate(to ?? isoDateOnly(new Date()))}` : `Up to ${longDate(to ?? isoDateOnly(new Date()))}`;

async function sendPdf(res: Response, printable: LedgerPrintable, filename: string) {
  const pdf = await renderLedgerPdf(printable, await pdfCompany(printable.title));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
}

async function branchName(id: string | undefined) {
  if (!id) return null;
  return (await prisma.branch.findUnique({ where: { id }, select: { name: true } }))?.name ?? null;
}

ledgerRouter.get('/general-ledger/pdf', async (req, res) => {
  const q = parse(generalLedgerQuerySchema, req.query);
  const gl = await generalLedger(q);
  const branch = await branchName(q.branchId);
  const printable: LedgerPrintable = {
    title: `General Ledger: ${gl.account.code} ${gl.account.name}`,
    subtitle: periodText(gl.dateFrom, gl.dateTo),
    meta: [['Account', `${gl.account.code} ${gl.account.name}`], ...(branch ? ([['Branch', branch]] as [string, string][]) : []), ['Currency', 'GHS']],
    landscape: true,
    columns: [
      { label: 'Date', align: 'left', weight: 0.9 },
      { label: 'Journal', align: 'left', weight: 1.1 },
      { label: 'Description', align: 'left', weight: 3.6 },
      { label: 'Source', align: 'left', weight: 1 },
      { label: 'Debit', align: 'right', weight: 1.1 },
      { label: 'Credit', align: 'right', weight: 1.1 },
      { label: 'Balance', align: 'right', weight: 1.2 },
    ],
    rows: [
      { cells: ['', '', 'Opening balance', '', '', '', printAmount(gl.opening)], style: 'subtotal' },
      ...gl.rows.map((r) => ({
        cells: [
          r.date,
          r.number,
          [r.memo, r.description, r.counterparty].filter(Boolean).join(' · '),
          JOURNAL_SOURCE_LABELS[r.source],
          Number(r.debit) ? printAmount(r.debit) : '',
          Number(r.credit) ? printAmount(r.credit) : '',
          printAmount(r.balance),
        ],
        style: 'line' as const,
      })),
      { cells: ['', '', 'Closing balance', '', printAmount(gl.totalDebit), printAmount(gl.totalCredit), printAmount(gl.closing)], style: 'total' },
    ],
    notes: [
      'Balances are debit positive; amounts in brackets are credit balances.',
      ...(gl.truncated ? ['Only the first 2,000 lines are printed. Narrow the dates to print the rest.'] : []),
    ],
  };
  await sendPdf(res, printable, `general-ledger-${gl.account.code}`);
});

/**
 * Trial balance. With only an end date it is the balance of every account as at that date;
 * with a start date too it shows only what moved in the period.
 */
async function trialBalance(q: z.output<typeof trialBalanceQuerySchema>): Promise<TrialBalanceDto> {
  const scope = Prisma.sql`${dateBetween(q.dateFrom, q.dateTo)} ${q.branchId ? Prisma.sql`AND l."branchId" = ${q.branchId}::uuid` : Prisma.empty}`;
  const [accounts, balances] = await Promise.all([
    prisma.ledgerAccount.findMany({ orderBy: { code: 'asc' } }),
    postedBalances(prisma, scope),
  ]);
  let totalDebit = ZERO;
  let totalCredit = ZERO;
  const rows = accounts.flatMap((a) => {
    const b = balances.get(a.id);
    if (!b) return [];
    const net = b.debit.minus(b.credit);
    if (net.isZero()) return [];
    const debit = net.gt(0) ? net : ZERO;
    const credit = net.lt(0) ? net.neg() : ZERO;
    totalDebit = totalDebit.plus(debit);
    totalCredit = totalCredit.plus(credit);
    return [{ accountId: a.id, code: a.code, name: a.name, type: a.type, group: a.group as LedgerGroup, debit: decimalString(debit), credit: decimalString(credit) }];
  });
  const dto: TrialBalanceDto = {
    dateFrom: q.dateFrom ?? null,
    dateTo: q.dateTo ?? null,
    rows,
    totalDebit: decimalString(totalDebit),
    totalCredit: decimalString(totalCredit),
    balanced: totalDebit.eq(totalCredit),
  };
  return dto;
}

ledgerRouter.get('/trial-balance', async (req, res) => {
  ok(res, await trialBalance(parse(trialBalanceQuerySchema, req.query)));
});

ledgerRouter.get('/trial-balance/pdf', async (req, res) => {
  const q = parse(trialBalanceQuerySchema, req.query);
  const tb = await trialBalance(q);
  const branch = await branchName(q.branchId);
  const rows: LedgerPrintable['rows'] = LEDGER_ACCOUNT_TYPES.flatMap((type) => {
    const inType = tb.rows.filter((r) => r.type === type);
    if (!inType.length) return [];
    return [
      { cells: [LEDGER_ACCOUNT_TYPE_LABELS[type]], style: 'heading' as const },
      ...inType.map((r) => ({
        cells: [r.code, r.name, Number(r.debit) ? printAmount(r.debit) : '', Number(r.credit) ? printAmount(r.credit) : ''],
        style: 'line' as const,
      })),
    ];
  });
  rows.push({ cells: ['', 'Total', printAmount(tb.totalDebit), printAmount(tb.totalCredit)], style: 'total' });
  const period = periodText(tb.dateFrom, tb.dateTo);
  await sendPdf(
    res,
    {
      title: 'Trial Balance',
      subtitle: period,
      meta: [['Period', period], ...(branch ? ([['Branch', branch]] as [string, string][]) : []), ['Currency', 'GHS']],
      columns: [
        { label: 'Code', align: 'left', weight: 0.7 },
        { label: 'Account', align: 'left', weight: 3.4 },
        { label: 'Debit', align: 'right', weight: 1.3 },
        { label: 'Credit', align: 'right', weight: 1.3 },
      ],
      rows,
      notes: [tb.balanced ? 'Debits equal credits.' : 'Check failed: debits and credits are not equal.'],
    },
    `trial-balance-${tb.dateTo ?? 'to-date'}`,
  );
});

// ── Exceptions ─────────────────────────────────────────────────────────────────

ledgerRouter.get('/exceptions', async (_req, res) => {
  const [held, unallocated, transit] = await Promise.all([
    prisma.journalEntry.findMany({ where: { status: 'held' }, include: entryInclude, orderBy: [{ date: 'asc' }, { number: 'asc' }], take: 200 }),
    prisma.$queryRaw<{ category: string | null; count: bigint; amount: Prisma.Decimal }[]>`
      SELECT l."description" AS category, COUNT(*) AS count, SUM(l."debit" - l."credit") AS amount
      FROM journal_lines l
      JOIN journal_entries e ON e."id" = l."entryId"
      JOIN ledger_accounts a ON a."id" = l."accountId"
      WHERE e."status" = 'posted' AND a."systemKey" = 'unallocated_expense'
      GROUP BY l."description"
      HAVING SUM(l."debit" - l."credit") <> 0
      ORDER BY 3 DESC`,
    prisma.$queryRaw<{ balance: Prisma.Decimal | null }[]>`
      SELECT SUM(l."debit" - l."credit") AS balance
      FROM journal_lines l
      JOIN journal_entries e ON e."id" = l."entryId"
      JOIN ledger_accounts a ON a."id" = l."accountId"
      WHERE e."status" = 'posted' AND a."systemKey" = 'stock_in_transit'`,
  ]);
  const paths = await sourcePaths(prisma, held);
  const dto: LedgerExceptionsDto = {
    held: held.map((e) => toDto(e, paths.get(e.id) ?? null)),
    unallocated: unallocated.map((u) => ({ category: u.category ?? '(no category)', count: Number(u.count), amount: decimalString(u.amount) })),
    inTransit: decimalString(D(transit[0]?.balance)),
  };
  ok(res, dto);
});

/**
 * Move what a category put on Unallocated expenses to the right account, and remember the
 * choice so later expenses of that category post there directly.
 */
ledgerRouter.post('/exceptions/reclassify', async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(reclassifyExpensesSchema, req.body);
  const entryId = await prisma.$transaction(async (tx) => {
    const target = await tx.ledgerAccount.findUnique({ where: { id: input.accountId } });
    if (!target || (target.type !== 'expense' && target.type !== 'income') || !target.isPosting || !target.isActive) {
      const message = 'Choose an active expense or income account.';
      throw new AppError('VALIDATION_FAILED', message, { accountId: message });
    }
    const unallocated = await tx.ledgerAccount.findUniqueOrThrow({ where: { systemKey: 'unallocated_expense' } });
    const settings = await tx.ledgerSettings.findUniqueOrThrow({ where: { id: 1 } });
    await tx.ledgerSettings.update({
      where: { id: 1 },
      data: {
        expenseCategoryAccounts: {
          ...((settings.expenseCategoryAccounts ?? {}) as Record<string, string>),
          [categoryKey(input.category)]: target.id,
        },
      },
    });
    const lines = await tx.journalLine.findMany({
      where: { accountId: unallocated.id, description: input.category, entry: { status: 'posted' } },
      select: { debit: true, credit: true, branchId: true },
    });
    // One pair of lines per branch, so branch figures stay right.
    const byBranch = new Map<string | null, Prisma.Decimal>();
    for (const l of lines) byBranch.set(l.branchId, (byBranch.get(l.branchId) ?? ZERO).plus(l.debit).minus(l.credit));
    const moves = [...byBranch].filter(([, amount]) => !amount.isZero());
    let id: string | null = null;
    if (moves.length) {
      const today = new Date();
      const entry = await tx.journalEntry.create({
        data: {
          number: await nextDocumentNumber(tx, 'journal', { date: today }),
          date: today,
          memo: `Reclassify "${input.category}" expenses to ${target.code} ${target.name}`,
          source: 'manual',
          status: 'draft',
          currency: LEDGER_BASE_CURRENCY,
          createdById: ctx.profileId,
          lines: {
            create: moves.flatMap(([branchId, amount], i) => {
              const debitTarget = amount.gt(0);
              const value = amount.abs();
              return [
                { lineNo: i * 2 + 1, accountId: target.id, debit: debitTarget ? value : ZERO, credit: debitTarget ? ZERO : value, txnDebit: debitTarget ? value : ZERO, txnCredit: debitTarget ? ZERO : value, description: input.category, branchId },
                { lineNo: i * 2 + 2, accountId: unallocated.id, debit: debitTarget ? ZERO : value, credit: debitTarget ? value : ZERO, txnDebit: debitTarget ? ZERO : value, txnCredit: debitTarget ? value : ZERO, description: input.category, branchId },
              ];
            }),
          },
        },
      });
      await tx.journalEntry.update({ where: { id: entry.id }, data: { status: 'posted', postedAt: new Date(), postedById: ctx.profileId } });
      id = entry.id;
    }
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.category_mapped',
      entityType: 'ledger_account',
      entityId: target.id,
      summary: `Expense category "${input.category}" now posts to ${target.code} ${target.name}`,
    });
    return id;
  });
  ok(res, entryId ? await entryDto(prisma, entryId) : null);
});

// ── Settings and exchange rates ────────────────────────────────────────────────

async function settingsDto(db: Db): Promise<LedgerSettingsDto> {
  const settings = await ledgerSettings(db as Tx);
  if (!settings) throw invalidState('The books have not been set up yet.');
  const opening = await db.journalEntry.count({ where: { source: 'opening_balance', status: 'posted' } });
  return {
    booksStartDate: isoDateOnly(settings.booksStartDate),
    methodAccounts: settings.methodAccounts,
    hasOpeningBalances: opening > 0,
    lockedUntil: settings.lockedUntil ? isoDateOnly(settings.lockedUntil) : null,
    corporateTaxRate: decimalString(settings.corporateTaxRate),
    financialYearStartMonth: settings.financialYearStartMonth,
  };
}

ledgerRouter.get('/settings', async (_req, res) => {
  ok(res, await settingsDto(prisma));
});

ledgerRouter.put('/settings', async (req, res) => {
  const input = parse(ledgerSettingsInputSchema, req.body);
  await prisma.$transaction(async (tx) => {
    const before = await ledgerSettings(tx);
    if (!before) throw invalidState('The books have not been set up yet.');
    if (input.booksStartDate !== isoDateOnly(before.booksStartDate)) {
      const posted = await tx.journalEntry.count({ where: { status: { in: ['posted', 'held'] } } });
      if (posted > 0) throw invalidState('The books already have entries, so their start date can no longer change.');
    }
    const ids = [...new Set(Object.values(input.methodAccounts))];
    const accounts = await tx.ledgerAccount.findMany({ where: { id: { in: ids }, group: 'bank_cash', isPosting: true, isActive: true } });
    if (accounts.length !== ids.length) throw invalidState('Each payment method must pay into an active cash or bank account.');
    await tx.ledgerSettings.update({
      where: { id: 1 },
      data: {
        booksStartDate: dateFromIso(input.booksStartDate),
        methodAccounts: input.methodAccounts,
        ...(input.corporateTaxRate !== undefined ? { corporateTaxRate: input.corporateTaxRate } : {}),
        ...(input.financialYearStartMonth !== undefined ? { financialYearStartMonth: input.financialYearStartMonth } : {}),
      },
    });
    const changes = [`books start ${input.booksStartDate}`];
    if (input.corporateTaxRate !== undefined && !before.corporateTaxRate.eq(input.corporateTaxRate)) {
      changes.push(`corporate tax rate ${input.corporateTaxRate}%`);
    }
    if (input.financialYearStartMonth !== undefined && input.financialYearStartMonth !== before.financialYearStartMonth) {
      changes.push(`financial year starts in month ${input.financialYearStartMonth}`);
    }
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.settings_updated',
      entityType: 'ledger_settings',
      entityId: null,
      summary: `Accounting settings updated (${changes.join(', ')})`,
    });
  });
  ok(res, await settingsDto(prisma));
});

/**
 * Lock the books up to a date: the database then refuses any entry dated on or before it.
 * Moving the lock back reopens a period and needs a reason, kept in the audit log.
 */
ledgerRouter.put('/settings/lock', async (req, res) => {
  const input = parse(ledgerLockSchema, req.body);
  await prisma.$transaction(async (tx) => {
    const before = await ledgerSettings(tx);
    if (!before) throw invalidState('The books have not been set up yet.');
    const previous = before.lockedUntil ? isoDateOnly(before.lockedUntil) : null;
    const next = input.lockedUntil;
    if (next === previous) return;
    if (next) {
      const today = isoDateOnly(new Date());
      if (next >= today) {
        const message = 'Lock up to yesterday at the latest: today is still being recorded.';
        throw new AppError('VALIDATION_FAILED', message, { lockedUntil: message });
      }
      if (next < isoDateOnly(before.booksStartDate)) {
        const message = `The books start on ${longDate(isoDateOnly(before.booksStartDate))}. Lock a date on or after it.`;
        throw new AppError('VALIDATION_FAILED', message, { lockedUntil: message });
      }
    }
    const reopening = previous !== null && (next === null || next < previous);
    if (reopening && !input.reason) {
      const message = 'Say why the locked period is being reopened.';
      throw new AppError('VALIDATION_FAILED', message, { reason: message });
    }
    await tx.ledgerSettings.update({ where: { id: 1 }, data: { lockedUntil: next ? dateFromIso(next) : null } });
    await recordAudit(tx, actorFrom(req), {
      action: reopening ? 'ledger.period_reopened' : 'ledger.period_locked',
      entityType: 'ledger_settings',
      entityId: null,
      summary: next
        ? `Books locked up to ${next}${previous ? ` (was ${previous})` : ''}${input.reason ? `: ${input.reason}` : ''}`
        : `Books unlocked (were locked up to ${previous}): ${input.reason}`,
    });
  });
  ok(res, await settingsDto(prisma));
});

// ── Journal templates ──────────────────────────────────────────────────────────

type TemplateLine = { accountId: string | null; side: 'debit' | 'credit'; description?: string | null };

async function templateDtos(db: Db, where: Prisma.JournalTemplateWhereInput = {}): Promise<JournalTemplateDto[]> {
  const rows = await db.journalTemplate.findMany({ where, orderBy: { name: 'asc' } });
  const ids = [...new Set(rows.flatMap((r) => (r.lines as TemplateLine[]).map((l) => l.accountId).filter((id): id is string => Boolean(id))))];
  const accounts = new Map((await db.ledgerAccount.findMany({ where: { id: { in: ids } } })).map((a) => [a.id, a]));
  return rows.map((r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    memo: r.memo,
    // A line whose account no longer exists is dropped rather than breaking the template.
    lines: (r.lines as TemplateLine[]).flatMap((l) => {
      const a = l.accountId ? accounts.get(l.accountId) : undefined;
      return a ? [{ accountId: a.id, accountCode: a.code, accountName: a.name, side: l.side, description: l.description ?? null }] : [];
    }),
  }));
}

async function checkTemplateAccounts(tx: Tx, lines: { accountId: string }[]) {
  const ids = [...new Set(lines.map((l) => l.accountId))];
  const found = await tx.ledgerAccount.count({ where: { id: { in: ids }, isPosting: true, isActive: true } });
  if (found !== ids.length) throw new AppError('VALIDATION_FAILED', 'Every line needs an active posting account.', { lines: 'Choose active posting accounts.' });
}

ledgerRouter.get('/templates', async (_req, res) => {
  ok(res, await templateDtos(prisma));
});

ledgerRouter.post('/templates', async (req, res) => {
  const input = parse(journalTemplateInputSchema, req.body);
  const id = await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        await checkTemplateAccounts(tx, input.lines);
        const row = await tx.journalTemplate.create({
          data: { name: input.name, memo: input.memo, lines: input.lines.map((l) => ({ ...l, description: l.description ?? null })) },
        });
        await recordAudit(tx, actorFrom(req), {
          action: 'ledger.template_created',
          entityType: 'journal_template',
          entityId: row.id,
          summary: `Journal template "${row.name}" added`,
        });
        return row.id;
      }),
    { name: 'A template with this name already exists.' },
  );
  created(res, (await templateDtos(prisma, { id }))[0]);
});

ledgerRouter.put('/templates/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(journalTemplateInputSchema, req.body);
  await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        if (!(await tx.journalTemplate.findUnique({ where: { id } }))) throw notFound('The template');
        await checkTemplateAccounts(tx, input.lines);
        await tx.journalTemplate.update({
          where: { id },
          data: { name: input.name, memo: input.memo, lines: input.lines.map((l) => ({ ...l, description: l.description ?? null })) },
        });
        await recordAudit(tx, actorFrom(req), {
          action: 'ledger.template_updated',
          entityType: 'journal_template',
          entityId: id,
          summary: `Journal template "${input.name}" updated`,
        });
      }),
    { name: 'A template with this name already exists.' },
  );
  ok(res, (await templateDtos(prisma, { id }))[0]);
});

ledgerRouter.delete('/templates/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const row = await tx.journalTemplate.findUnique({ where: { id } });
    if (!row) throw notFound('The template');
    if (row.key) throw invalidState('The app links to this template, so it can be changed but not removed.');
    await tx.journalTemplate.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.template_deleted',
      entityType: 'journal_template',
      entityId: id,
      summary: `Journal template "${row.name}" removed`,
    });
  });
  res.status(204).end();
});

const rateDto = (r: { id: string; currency: string; date: Date; rate: Prisma.Decimal }): FxRateDto => ({
  id: r.id,
  currency: r.currency as FxRateDto['currency'],
  date: isoDateOnly(r.date),
  rate: decimalString(r.rate, 6),
});

ledgerRouter.get('/fx-rates', async (_req, res) => {
  const rows = await prisma.fxRate.findMany({ orderBy: [{ date: 'desc' }, { currency: 'asc' }], take: 200 });
  ok(res, rows.map(rateDto));
});

ledgerRouter.post('/fx-rates', async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(fxRateInputSchema, req.body);
  const row = await prisma.$transaction(async (tx) => {
    const rate = await tx.fxRate.upsert({
      where: { currency_date: { currency: input.currency, date: dateFromIso(input.date) } },
      create: { currency: input.currency, date: dateFromIso(input.date), rate: input.rate, createdById: ctx.profileId },
      update: { rate: input.rate },
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.fx_rate_saved',
      entityType: 'fx_rate',
      entityId: rate.id,
      summary: `${input.currency} rate for ${input.date} set to ${input.rate}`,
    });
    return rate;
  });
  created(res, rateDto(row));
});

ledgerRouter.delete('/fx-rates/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const rate = await tx.fxRate.findUnique({ where: { id } });
    if (!rate) throw notFound('The rate');
    await tx.fxRate.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), {
      action: 'ledger.fx_rate_deleted',
      entityType: 'fx_rate',
      entityId: id,
      summary: `${rate.currency} rate for ${isoDateOnly(rate.date)} removed`,
    });
  });
  res.status(204).end();
});

// Financial statements, the Books home summary and balance breakdowns.
ledgerRouter.use(ledgerReportsRouter);
ledgerRouter.use(booksPayablesRouter);
ledgerRouter.use(booksBankRouter);
ledgerRouter.use(booksAssetsRouter);
ledgerRouter.use(booksPayrollRouter);
ledgerRouter.use(booksExpenseCategoriesRouter);

/** Payment methods in a fixed order, for the settings screen. */
export const LEDGER_PAYMENT_METHODS = PAYMENT_METHODS;
export const isDebitNormal = (type: LedgerAccountType) => DEBIT_NORMAL_TYPES.includes(type);
