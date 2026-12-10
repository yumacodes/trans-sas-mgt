import { Router } from 'express';
import { Prisma } from '@prisma/client';
import {
  LEDGER_BASE_CURRENCY,
  assetCategoryInputSchema,
  assetDisposeSchema,
  assetRegisterQuerySchema,
  assetScheduleQuerySchema,
  depreciationRunSchema,
  fixedAssetInputSchema,
  ignoreLineSchema,
  monthString,
  uuid,
  type AssetCategoryDto,
  type AssetMethod,
  type AssetRegisterDto,
  type AssetScheduleDto,
  type DepreciationPreviewDto,
  type DepreciationRunDto,
  type FixedAssetDto,
  type UnregisteredLineDto,
} from '@tsm/shared';
import { z } from 'zod';
import { getAuth } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { AppError, invalidState, notFound, withFriendlyErrors } from '../lib/errors';
import { prisma, type Db, type Tx } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { dateFromIso, decimalString, iso, isoDateOnly, optionalDecimalString, optionalIsoDateOnly } from '../lib/serialize';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from '../services/audit';
import { chargeFor, monthEndDate, monthFromIndex, monthIndex } from '../services/depreciation';
import { nextDocumentNumber } from '../services/document-numbers';
import { ledgerSettings, postToLedger, reverseFromSource, type PostingLine } from '../services/ledger-posting';
import { printAmount, renderLedgerPdf, type LedgerPrintable } from '../services/ledger-pdf';
import { longDate } from '../services/ledger-statements';
import { pdfCompany } from '../services/pdf-company';
import { firstPrepaidMonth, prepaidSchedule, releasesDue } from '../services/prepayments';

/**
 * The fixed asset register: what the company owns, monthly depreciation posted as one
 * entry, disposals with their gain or loss, and the register and movement schedule the
 * auditor asks for. Mounted inside the ledger router (Account Officer only).
 */
export const booksAssetsRouter = Router();

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const ZERO = new Prisma.Decimal(0);
const today = () => isoDateOnly(new Date());
const label = (a: { code: string; name: string }) => `${a.code} ${a.name}`;
const monthOf = (d: Date | string) => (typeof d === 'string' ? d : isoDateOnly(d)).slice(0, 7);

async function booksStart(db: Db) {
  const s = await ledgerSettings(db as Tx);
  if (!s) throw invalidState('The books have not been set up.');
  return s;
}

// ── Categories ────────────────────────────────────────────────────────────────

booksAssetsRouter.get('/assets/categories', async (_req, res) => {
  const rows = await prisma.assetCategory.findMany({
    orderBy: { name: 'asc' },
    include: { account: { select: { code: true, name: true } }, expenseAccount: { select: { code: true, name: true } }, _count: { select: { assets: true } } },
  });
  const dto: AssetCategoryDto[] = rows.map((c) => ({
    id: c.id,
    name: c.name,
    accountId: c.accountId,
    accountLabel: label(c.account),
    expenseAccountId: c.expenseAccountId,
    expenseAccountLabel: label(c.expenseAccount),
    lifeMonths: c.lifeMonths,
    method: c.method as AssetMethod,
    ratePercent: optionalDecimalString(c.ratePercent),
    isActive: c.isActive,
    assetCount: c._count.assets,
  }));
  ok(res, dto);
});

async function checkCategoryAccounts(db: Db, accountId: string, expenseAccountId: string) {
  const [a, x] = await Promise.all([
    db.ledgerAccount.findUnique({ where: { id: accountId }, select: { group: true, isPosting: true, systemKey: true } }),
    db.ledgerAccount.findUnique({ where: { id: expenseAccountId }, select: { type: true, isPosting: true } }),
  ]);
  if (!a || a.group !== 'non_current_asset' || !a.isPosting || a.systemKey === 'accumulated_depreciation') {
    throw new AppError('VALIDATION_FAILED', 'Choose a non-current asset account.', { accountId: 'Choose a non-current asset account.' });
  }
  if (!x || x.type !== 'expense' || !x.isPosting) {
    throw new AppError('VALIDATION_FAILED', 'Choose an expense account for the depreciation.', { expenseAccountId: 'Choose an expense account.' });
  }
}

booksAssetsRouter.post('/assets/categories', async (req, res) => {
  const input = parse(assetCategoryInputSchema, req.body);
  await checkCategoryAccounts(prisma, input.accountId, input.expenseAccountId);
  const row = await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        const c = await tx.assetCategory.create({ data: { ...input, ratePercent: input.ratePercent ? D(input.ratePercent) : null } });
        await recordAudit(tx, actorFrom(req), { action: 'asset_category.created', entityType: 'asset_category', entityId: c.id, summary: `Asset category ${c.name} added` });
        return c;
      }),
    { name: 'There is already a category with this name.' },
  );
  created(res, { id: row.id });
});

booksAssetsRouter.put('/assets/categories/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(assetCategoryInputSchema.and(z.object({ isActive: z.boolean().default(true) })), req.body);
  await checkCategoryAccounts(prisma, input.accountId, input.expenseAccountId);
  await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        const before = await tx.assetCategory.findUnique({ where: { id }, include: { _count: { select: { assets: true } } } });
        if (!before) throw notFound('The category');
        if (before._count.assets && before.accountId !== input.accountId) {
          throw invalidState('Assets are registered in this category, so its asset account can’t change.');
        }
        await tx.assetCategory.update({ where: { id }, data: { ...input, ratePercent: input.ratePercent ? D(input.ratePercent) : null } });
        await recordAudit(tx, actorFrom(req), { action: 'asset_category.updated', entityType: 'asset_category', entityId: id, summary: `Asset category ${input.name} changed` });
      }),
    { name: 'There is already a category with this name.' },
  );
  ok(res, { id });
});

// ── Assets ────────────────────────────────────────────────────────────────────

const assetInclude = {
  category: { include: { account: { select: { id: true, code: true, name: true } }, expenseAccount: { select: { id: true, code: true, name: true } } } },
  branch: { select: { name: true } },
  supplier: { select: { name: true } },
  depreciation: { orderBy: { month: 'asc' } },
} satisfies Prisma.FixedAssetInclude;
type AssetRow = Prisma.FixedAssetGetPayload<{ include: typeof assetInclude }>;

const depreciable = (a: AssetRow) => ({
  purchaseDate: isoDateOnly(a.purchaseDate),
  cost: a.cost,
  residualValue: a.residualValue,
  lifeMonths: a.lifeMonths,
  method: a.method,
  ratePercent: a.ratePercent,
  openingAccumulated: a.openingAccumulated,
});

/** Accumulated depreciation as at the end of a month (or everything charged). */
function accumulatedAt(a: AssetRow, month?: string) {
  return a.depreciation.filter((c) => !month || monthOf(c.month) <= month).reduce((s, c) => s.plus(D(c.amount)), D(a.openingAccumulated));
}

function assetDto(a: AssetRow, startOfBooks: string): FixedAssetDto {
  const accumulated = accumulatedAt(a);
  const charged = a.depreciation.reduce((s, c) => s.plus(D(c.amount)), ZERO);
  const last = a.depreciation.at(-1);
  const lastMonth = last ? monthOf(last.month) : null;
  const nextMonth = monthFromIndex(Math.max(monthIndex(lastMonth ?? monthOf(today())) + (lastMonth ? 1 : 0), monthIndex(startOfBooks)));
  const next = a.status === 'active' ? chargeFor(depreciable(a), nextMonth, startOfBooks, charged) : ZERO;
  return {
    id: a.id,
    number: a.number,
    name: a.name,
    tag: a.tag,
    categoryId: a.categoryId,
    categoryName: a.category.name,
    accountLabel: label(a.category.account),
    branchId: a.branchId,
    branchName: a.branch?.name ?? null,
    supplierId: a.supplierId,
    supplierName: a.supplier?.name ?? null,
    purchaseDate: isoDateOnly(a.purchaseDate),
    cost: decimalString(a.cost),
    residualValue: decimalString(a.residualValue),
    lifeMonths: a.lifeMonths,
    method: a.method as AssetMethod,
    ratePercent: optionalDecimalString(a.ratePercent),
    openingAccumulated: decimalString(a.openingAccumulated),
    accumulated: decimalString(accumulated),
    bookValue: decimalString(D(a.cost).minus(accumulated)),
    monthlyCharge: decimalString(next),
    depreciatedTo: lastMonth,
    sourceLineId: a.sourceLineId,
    status: a.status as 'active' | 'disposed',
    disposedOn: optionalIsoDateOnly(a.disposedOn),
    proceeds: optionalDecimalString(a.proceeds),
    disposalEntryId: a.disposalEntryId,
    disposalNote: a.disposalNote,
    notes: a.notes,
    charges: a.depreciation.map((c) => ({ month: monthOf(c.month), amount: decimalString(c.amount), runId: c.runId })),
    createdAt: iso(a.createdAt),
  };
}

booksAssetsRouter.get('/assets', async (req, res) => {
  const q = parse(z.object({ status: z.enum(['active', 'disposed']).optional(), categoryId: uuid.optional(), q: z.string().trim().max(200).optional() }), req.query);
  const settings = await booksStart(prisma);
  const rows = await prisma.fixedAsset.findMany({
    where: {
      ...(q.status ? { status: q.status } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { number: { contains: q.q, mode: 'insensitive' } }, { tag: { contains: q.q, mode: 'insensitive' } }] } : {}),
    },
    include: assetInclude,
    orderBy: [{ purchaseDate: 'desc' }, { number: 'desc' }],
    take: 2000,
  });
  ok(res, rows.map((a) => assetDto(a, isoDateOnly(settings.booksStartDate))));
});

async function loadAsset(db: Db, id: string) {
  const a = await db.fixedAsset.findUnique({ where: { id }, include: assetInclude });
  if (!a) throw notFound('The asset');
  return a;
}

booksAssetsRouter.get('/assets/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const settings = await booksStart(prisma);
  ok(res, assetDto(await loadAsset(prisma, id), isoDateOnly(settings.booksStartDate)));
});

type AssetInput = z.output<typeof fixedAssetInputSchema>;

async function assetData(tx: Tx, input: AssetInput, excludeAssetId?: string) {
  const category = await tx.assetCategory.findUnique({ where: { id: input.categoryId } });
  if (!category) throw new AppError('VALIDATION_FAILED', 'Choose a category.', { categoryId: 'Choose a category.' });
  const settings = await booksStart(tx);
  const startOfBooks = isoDateOnly(settings.booksStartDate);
  if (input.purchaseDate >= startOfBooks && D(input.openingAccumulated).gt(0)) {
    throw new AppError('VALIDATION_FAILED', 'Only an asset bought before the books start has depreciation brought in.', {
      openingAccumulated: 'Leave at zero for an asset bought after the books start.',
    });
  }
  if (input.sourceLineId) {
    const line = await tx.journalLine.findUnique({ where: { id: input.sourceLineId }, include: { entry: { select: { status: true } } } });
    if (!line || line.entry.status !== 'posted' || line.accountId !== category.accountId) {
      throw invalidState('That book line is not a posted line on this category’s asset account.');
    }
    const registered = await tx.fixedAsset.aggregate({ where: { sourceLineId: line.id, ...(excludeAssetId ? { id: { not: excludeAssetId } } : {}) }, _sum: { cost: true } });
    const left = D(line.debit).minus(D(registered._sum.cost));
    if (D(input.cost).gt(left)) throw invalidState(`Only ${left.toFixed(2)} of that book line is not yet in the register.`);
  }
  return {
    name: input.name,
    tag: input.tag ?? null,
    categoryId: input.categoryId,
    branchId: input.branchId ?? null,
    supplierId: input.supplierId ?? null,
    purchaseDate: dateFromIso(input.purchaseDate),
    cost: D(input.cost),
    residualValue: D(input.residualValue),
    lifeMonths: input.lifeMonths,
    method: input.method,
    ratePercent: input.ratePercent ? D(input.ratePercent) : null,
    openingAccumulated: D(input.openingAccumulated),
    sourceLineId: input.sourceLineId ?? null,
    notes: input.notes ?? null,
  };
}

booksAssetsRouter.post('/assets', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(fixedAssetInputSchema, req.body);
  const id = await prisma.$transaction(async (tx) => {
    const data = await assetData(tx, input);
    const asset = await tx.fixedAsset.create({
      data: { ...data, number: await nextDocumentNumber(tx, 'asset', { date: data.purchaseDate }), createdById: ctx.profileId },
    });
    await recordAudit(tx, actorFrom(req), { action: 'asset.created', entityType: 'fixed_asset', entityId: asset.id, summary: `Asset ${asset.number} ${asset.name} registered at ${D(input.cost).toFixed(2)}` });
    return asset.id;
  });
  const settings = await booksStart(prisma);
  created(res, assetDto(await loadAsset(prisma, id), isoDateOnly(settings.booksStartDate)));
});

booksAssetsRouter.put('/assets/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(fixedAssetInputSchema, req.body);
  await prisma.$transaction(async (tx) => {
    const before = await loadAsset(tx, id);
    if (before.status === 'disposed') throw invalidState('A disposed asset can’t be changed.');
    const data = await assetData(tx, input, id);
    if (before.depreciation.length) {
      // Once depreciated, only details that don't change the figures may be edited.
      const changed = (['categoryId', 'cost', 'residualValue', 'lifeMonths', 'method', 'openingAccumulated'] as const).filter(
        (k) => String(data[k]) !== String(before[k]),
      );
      if (changed.length || isoDateOnly(data.purchaseDate) !== isoDateOnly(before.purchaseDate)) {
        throw invalidState('Depreciation has been charged on this asset, so its cost, dates, life and method can’t change. Undo the depreciation runs first.');
      }
    }
    await tx.fixedAsset.update({ where: { id }, data });
    await recordAudit(tx, actorFrom(req), { action: 'asset.updated', entityType: 'fixed_asset', entityId: id, summary: `Asset ${before.number} changed` });
  });
  const settings = await booksStart(prisma);
  ok(res, assetDto(await loadAsset(prisma, id), isoDateOnly(settings.booksStartDate)));
});

booksAssetsRouter.delete('/assets/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const a = await loadAsset(tx, id);
    if (a.depreciation.length || a.status !== 'active') throw invalidState('Only an asset with no depreciation charged can be removed from the register.');
    await tx.fixedAsset.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), { action: 'asset.deleted', entityType: 'fixed_asset', entityId: id, summary: `Asset ${a.number} ${a.name} removed from the register` });
  });
  ok(res, { id });
});

booksAssetsRouter.post('/assets/:id/dispose', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const input = parse(assetDisposeSchema, req.body);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM fixed_assets WHERE id = ${id}::uuid FOR UPDATE`;
    const a = await loadAsset(tx, id);
    if (a.status !== 'active') throw invalidState('This asset has already been disposed of.');
    const settings = await booksStart(tx);
    const startOfBooks = isoDateOnly(settings.booksStartDate);
    if (input.date < isoDateOnly(a.purchaseDate)) throw invalidState('It can’t be disposed of before it was bought.');
    if (input.date < startOfBooks) throw invalidState('The disposal is dated before the books start.');
    if (input.date > today()) throw invalidState('A disposal can’t be dated in the future.');
    if (settings.lockedUntil && input.date <= isoDateOnly(settings.lockedUntil)) throw invalidState('The books are locked on that date.');
    const proceeds = D(input.proceeds);
    if (proceeds.gt(0)) {
      const acct = await tx.ledgerAccount.findUnique({ where: { id: input.proceedsAccountId! }, select: { group: true, isPosting: true } });
      if (!acct?.isPosting || acct.group !== 'bank_cash') throw new AppError('VALIDATION_FAILED', 'Choose the bank or cash account the money went into.', { proceedsAccountId: 'Choose a bank or cash account.' });
    }

    // Charge depreciation up to the disposal month first.
    const month = monthOf(input.date);
    const charged = a.depreciation.reduce((s, c) => s.plus(D(c.amount)), ZERO);
    const catchUp = a.depreciation.some((c) => monthOf(c.month) >= month) ? ZERO : chargeFor(depreciable(a), month, startOfBooks, charged);
    if (catchUp.gt(0)) await tx.assetDepreciation.create({ data: { assetId: id, month: dateFromIso(`${month}-01`), amount: catchUp } });
    const accumulated = D(a.openingAccumulated).plus(charged).plus(catchUp);
    const bookValue = D(a.cost).minus(accumulated);
    const gain = proceeds.minus(bookValue);
    const branchId = a.branchId;
    const lines: PostingLine[] = [
      ...(catchUp.gt(0)
        ? [
            { account: { id: a.category.expenseAccountId }, debit: catchUp, description: `Depreciation to disposal: ${a.name}`, branchId },
            { account: 'accumulated_depreciation' as const, credit: catchUp, description: a.name, branchId },
          ]
        : []),
      ...(proceeds.gt(0) ? [{ account: { id: input.proceedsAccountId! }, debit: proceeds, description: `Proceeds: ${a.name}`, branchId }] : []),
      { account: 'accumulated_depreciation', debit: accumulated, description: `Depreciation on ${a.name} written off`, branchId },
      { account: { id: a.category.accountId }, credit: a.cost, description: `Cost of ${a.name} (${a.number})`, branchId },
      ...(gain.isZero() ? [] : [{ account: gain.gt(0) ? ('disposal_gain' as const) : ('disposal_loss' as const), [gain.gt(0) ? 'credit' : 'debit']: gain.abs(), description: a.name, branchId }]),
    ];
    const entry = await postToLedger(tx, {
      source: 'asset_disposal',
      sourceType: 'fixed_asset',
      sourceId: id,
      date: dateFromIso(input.date),
      currency: LEDGER_BASE_CURRENCY,
      actorId: ctx.profileId,
      memo: `Disposal of ${a.number} ${a.name}: ${input.note}`,
      reference: a.number,
      lines,
    });
    await tx.fixedAsset.update({
      where: { id },
      data: {
        status: 'disposed',
        disposedOn: dateFromIso(input.date),
        proceeds,
        proceedsAccountId: proceeds.gt(0) ? input.proceedsAccountId! : null,
        disposalEntryId: entry?.id ?? null,
        disposalNote: input.note,
      },
    });
    await recordAudit(tx, actorFrom(req), {
      action: 'asset.disposed',
      entityType: 'fixed_asset',
      entityId: id,
      summary: `Asset ${a.number} ${a.name} disposed of on ${input.date} for ${proceeds.toFixed(2)}: ${gain.gte(0) ? 'gain' : 'loss'} of ${gain.abs().toFixed(2)}`,
    });
  });
  const settings = await booksStart(prisma);
  ok(res, assetDto(await loadAsset(prisma, id), isoDateOnly(settings.booksStartDate)));
});

// ── Not yet in the register ───────────────────────────────────────────────────

booksAssetsRouter.get('/assets-unregistered', async (_req, res) => {
  const rows = await prisma.$queryRaw<
    { id: string; entryId: string; number: string; date: Date; memo: string; accountId: string; code: string; name: string; supplierId: string | null; debit: Prisma.Decimal; registered: Prisma.Decimal | null }[]
  >`
    SELECT l."id", e."id" AS "entryId", e."number", e."date", e."memo", l."accountId", a."code", a."name", l."supplierId", l."debit",
      (SELECT SUM(f."cost") FROM fixed_assets f WHERE f."sourceLineId" = l."id") AS registered
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    JOIN ledger_accounts a ON a."id" = l."accountId"
    WHERE e."status" = 'posted' AND l."debit" > 0
      AND e."source" NOT IN ('asset_disposal', 'reversal')
      AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r."reversesId" = e."id")
      AND l."accountId" IN (SELECT "accountId" FROM asset_categories)
      AND NOT EXISTS (SELECT 1 FROM asset_ignored_lines i WHERE i."journalLineId" = l."id")
    ORDER BY e."date" DESC
    LIMIT 500`;
  const dto: UnregisteredLineDto[] = rows
    .filter((r) => D(r.registered).lt(D(r.debit)))
    .map((r) => ({
      journalLineId: r.id,
      entryId: r.entryId,
      number: r.number,
      date: isoDateOnly(r.date),
      memo: r.memo,
      accountId: r.accountId,
      accountLabel: `${r.code} ${r.name}`,
      supplierId: r.supplierId,
      amount: decimalString(r.debit),
      registered: decimalString(D(r.registered)),
    }));
  ok(res, dto);
});

booksAssetsRouter.post('/assets-unregistered/ignore', async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(ignoreLineSchema, req.body);
  await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        await tx.assetIgnoredLine.create({ data: { journalLineId: input.journalLineId, reason: input.reason, createdById: ctx.profileId } });
        await recordAudit(tx, actorFrom(req), { action: 'asset.line_ignored', entityType: 'journal_line', entityId: input.journalLineId, summary: `Book line marked as not an asset: ${input.reason}` });
      }),
    { journalLineId: 'That line is already marked as not an asset.' },
  );
  ok(res, { journalLineId: input.journalLineId });
});

// ── Monthly depreciation ──────────────────────────────────────────────────────

/** The month the next run must be for: the one after the last run, or the books start month. */
async function nextRunMonth(db: Db) {
  const settings = await booksStart(db);
  const last = await db.depreciationRun.findFirst({ orderBy: { month: 'desc' }, select: { month: true } });
  if (last) return monthFromIndex(monthIndex(monthOf(last.month)) + 1);
  // The first run is for the first month any asset depreciates in, so there are no empty runs to step through.
  const first = await db.fixedAsset.findFirst({ where: { status: 'active' }, orderBy: { purchaseDate: 'asc' }, select: { purchaseDate: true } });
  const startMonth = monthOf(settings.booksStartDate);
  // Prepaid expenses are charged by the same run, from the first month one covers.
  const candidates = [first ? monthFromIndex(monthIndex(monthOf(first.purchaseDate)) + 1) : null, await firstPrepaidMonth(db)].filter((m): m is string => Boolean(m));
  if (!candidates.length) return startMonth;
  const earliest = candidates.sort()[0]!;
  return earliest > startMonth ? earliest : startMonth;
}

async function preview(db: Db, month: string): Promise<DepreciationPreviewDto> {
  const settings = await booksStart(db);
  const startOfBooks = isoDateOnly(settings.booksStartDate);
  const end = monthEndDate(month);
  const [assets, run, next] = await Promise.all([
    db.fixedAsset.findMany({ where: { status: 'active', purchaseDate: { lte: end } }, include: assetInclude, orderBy: { number: 'asc' } }),
    db.depreciationRun.findUnique({ where: { month: dateFromIso(`${month}-01`) } }),
    nextRunMonth(db),
  ]);
  const lines: DepreciationPreviewDto['lines'] = [];
  const byCategory = new Map<string, { categoryName: string; expenseAccountLabel: string; amount: Prisma.Decimal }>();
  for (const a of assets) {
    const charged = a.depreciation.filter((c) => monthOf(c.month) < month).reduce((s, c) => s.plus(D(c.amount)), ZERO);
    const amount = run
      ? D(a.depreciation.find((c) => monthOf(c.month) === month)?.amount)
      : chargeFor(depreciable(a), month, startOfBooks, charged);
    if (amount.isZero()) continue;
    lines.push({ assetId: a.id, number: a.number, name: a.name, categoryName: a.category.name, amount: decimalString(amount) });
    const c = byCategory.get(a.categoryId) ?? { categoryName: a.category.name, expenseAccountLabel: label(a.category.expenseAccount), amount: ZERO };
    c.amount = c.amount.plus(amount);
    byCategory.set(a.categoryId, c);
  }
  const total = lines.reduce((s, l) => s.plus(D(l.amount)), ZERO);
  const prepayments = run
    ? await db.prepaymentRelease.findMany({ where: { runId: run.id }, include: { expense: { include: { expenseCategory: { include: { account: true } } } } }, orderBy: { month: 'asc' } }).then((rows) => {
        const by = new Map<string, DepreciationPreviewDto['prepayments'][number]>();
        for (const r of rows) {
          const a = r.expense.expenseCategory?.account;
          const p = by.get(r.expenseId) ?? { expenseId: r.expenseId, number: r.expense.number, category: r.expense.category, accountLabel: a ? label(a) : '', months: [], amount: '0.00' };
          p.months.push(monthOf(r.month));
          p.amount = D(p.amount).plus(D(r.amount)).toFixed(2);
          by.set(r.expenseId, p);
        }
        return [...by.values()];
      })
    : (await releasesDue(db, month)).map((r) => ({ expenseId: r.expenseId, number: r.number, category: r.category, accountLabel: r.accountLabel, months: r.months.map((m) => m.month), amount: r.amount }));
  const prepaymentTotal = prepayments.reduce((s, p) => s.plus(D(p.amount)), ZERO);
  return {
    month,
    nextMonth: next,
    alreadyRun: Boolean(run),
    lines,
    byCategory: [...byCategory.values()].map((c) => ({ ...c, amount: decimalString(c.amount) })),
    total: decimalString(total),
    prepayments,
    prepaymentTotal: decimalString(prepaymentTotal),
    prepaidSchedule: await prepaidSchedule(db),
  };
}

booksAssetsRouter.get('/depreciation/preview', async (req, res) => {
  const q = parse(z.object({ month: monthString.optional() }), req.query);
  ok(res, await preview(prisma, q.month ?? (await nextRunMonth(prisma))));
});

booksAssetsRouter.get('/depreciation/runs', async (_req, res) => {
  const runs = await prisma.depreciationRun.findMany({ orderBy: { month: 'desc' }, take: 120, include: { _count: { select: { charges: true } }, releases: { select: { amount: true } } } });
  const entries = await prisma.journalEntry.findMany({ where: { id: { in: runs.map((r) => r.entryId).filter((x): x is string => Boolean(x)) } }, select: { id: true, number: true } });
  const number = new Map(entries.map((e) => [e.id, e.number]));
  const dto: DepreciationRunDto[] = runs.map((r, i) => ({
    id: r.id,
    month: monthOf(r.month),
    total: decimalString(r.total),
    entryId: r.entryId,
    entryNumber: r.entryId ? (number.get(r.entryId) ?? null) : null,
    assets: r._count.charges,
    prepaid: decimalString(r.releases.reduce((s, x) => s.plus(D(x.amount)), ZERO)),
    createdAt: iso(r.createdAt),
    canUndo: i === 0,
  }));
  ok(res, dto);
});

booksAssetsRouter.post('/depreciation/run', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const { month } = parse(depreciationRunSchema, req.body);
  const result = await prisma.$transaction(async (tx) => {
    // One run at a time, in month order.
    await tx.$queryRaw`SELECT id FROM ledger_settings WHERE id = 1 FOR UPDATE`;
    const next = await nextRunMonth(tx);
    if (month !== next) throw invalidState(`Depreciation runs month by month. The next one is for ${next}.`);
    if (month > monthOf(today())) throw invalidState('A month can’t be depreciated before it starts.');
    const settings = await booksStart(tx);
    const end = monthEndDate(month);
    if (settings.lockedUntil && end <= settings.lockedUntil) throw invalidState(`The books are locked to ${isoDateOnly(settings.lockedUntil)}. Reopen the period to depreciate ${month}.`);
    const p = await preview(tx, month);
    const total = D(p.total);
    const run = await tx.depreciationRun.create({ data: { month: dateFromIso(`${month}-01`), total, createdById: ctx.profileId } });
    if (p.lines.length) {
      await tx.assetDepreciation.createMany({ data: p.lines.map((l) => ({ assetId: l.assetId, month: dateFromIso(`${month}-01`), amount: D(l.amount), runId: run.id })) });
    }
    const due = await releasesDue(tx, month);
    if (due.length) {
      await tx.prepaymentRelease.createMany({
        data: due.flatMap((r) => r.months.map((m) => ({ expenseId: r.expenseId, month: dateFromIso(`${m.month}-01`), amount: D(m.amount), runId: run.id }))),
      });
    }
    const lines: PostingLine[] = [];
    if (p.lines.length) {
      // One debit and one credit per category and branch.
      const assets = await tx.fixedAsset.findMany({ where: { id: { in: p.lines.map((l) => l.assetId) } }, include: { category: true } });
      const byId = new Map(assets.map((a) => [a.id, a]));
      const groups = new Map<string, { expense: string; name: string; branchId: string | null; amount: Prisma.Decimal }>();
      for (const l of p.lines) {
        const a = byId.get(l.assetId)!;
        const key = `${a.categoryId}|${a.branchId ?? ''}`;
        const g = groups.get(key) ?? { expense: a.category.expenseAccountId, name: a.category.name, branchId: a.branchId, amount: ZERO };
        g.amount = g.amount.plus(D(l.amount));
        groups.set(key, g);
      }
      for (const g of groups.values()) {
        lines.push({ account: { id: g.expense }, debit: g.amount, description: g.name, branchId: g.branchId });
        lines.push({ account: 'accumulated_depreciation', credit: g.amount, description: g.name, branchId: g.branchId });
      }
    }
    for (const r of due) {
      const description = `${r.category} (${r.number}) ${r.months.map((m) => m.month).join(', ')}`;
      lines.push({ account: { id: r.accountId }, debit: r.amount, description, branchId: r.branchId });
      lines.push({ account: 'prepaid_expenses', credit: r.amount, description, branchId: r.branchId });
    }
    if (lines.length) {
      const entry = await postToLedger(tx, {
        source: 'depreciation',
        sourceType: 'depreciation_run',
        sourceId: run.id,
        date: end,
        currency: LEDGER_BASE_CURRENCY,
        actorId: ctx.profileId,
        memo: `${p.lines.length ? 'Depreciation' : 'Prepaid expenses'}${p.lines.length && due.length ? ' and prepaid expenses' : ''} for ${longDate(`${month}-01`).replace(/^1 /, '')}`,
        reference: month,
        lines,
      });
      if (entry) await tx.depreciationRun.update({ where: { id: run.id }, data: { entryId: entry.id } });
    }
    await recordAudit(tx, actorFrom(req), { action: 'depreciation.run', entityType: 'depreciation_run', entityId: run.id, summary: `Month-end run for ${month}: depreciation ${total.toFixed(2)} on ${p.lines.length} assets, prepaid expenses ${p.prepaymentTotal} on ${p.prepayments.length} records` });
    return { id: run.id, total: decimalString(total), assets: p.lines.length };
  });
  created(res, result);
});

booksAssetsRouter.post('/depreciation/runs/:id/undo', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ledger_settings WHERE id = 1 FOR UPDATE`;
    const run = await tx.depreciationRun.findUnique({ where: { id } });
    if (!run) throw notFound('The depreciation run');
    const latest = await tx.depreciationRun.findFirst({ orderBy: { month: 'desc' }, select: { id: true } });
    if (latest?.id !== id) throw invalidState('Only the latest month’s depreciation can be undone.');
    const settings = await booksStart(tx);
    if (settings.lockedUntil && monthEndDate(monthOf(run.month)) <= settings.lockedUntil) throw invalidState('That month is locked.');
    const disposedSince = await tx.fixedAsset.count({ where: { status: 'disposed', depreciation: { some: { runId: id } } } });
    if (disposedSince) throw invalidState('An asset in this run has since been disposed of, so the run can’t be undone.');
    const voidedSince = await tx.prepaymentRelease.count({ where: { runId: id, expense: { status: { not: 'approved' } } } });
    if (voidedSince) throw invalidState('A prepaid expense charged in this run has since been voided, so the run can’t be undone.');
    await reverseFromSource(tx, { source: 'depreciation', sourceType: 'depreciation_run', sourceId: id, date: monthEndDate(monthOf(run.month)), reason: 'depreciation run undone', actorId: ctx.profileId });
    await tx.depreciationRun.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), { action: 'depreciation.undone', entityType: 'depreciation_run', entityId: id, summary: `Depreciation for ${monthOf(run.month)} undone` });
  });
  ok(res, { id });
});

// ── Register and schedule ─────────────────────────────────────────────────────

async function accountBalances(db: Db, accountIds: string[], asAt: string) {
  if (!accountIds.length) return new Map<string, Prisma.Decimal>();
  const rows = await db.$queryRaw<{ accountId: string; amount: Prisma.Decimal }[]>`
    SELECT l."accountId", SUM(l."debit" - l."credit") AS amount
    FROM journal_lines l JOIN journal_entries e ON e."id" = l."entryId"
    WHERE e."status" = 'posted' AND e."date" <= ${asAt}::date
      AND l."accountId" IN (${Prisma.join(accountIds.map((id) => Prisma.sql`${id}::uuid`))})
    GROUP BY l."accountId"`;
  return new Map(rows.map((r) => [r.accountId, D(r.amount)]));
}

export async function assetRegister(db: Db, asAt: string): Promise<AssetRegisterDto> {
  const month = monthOf(asAt);
  const at = dateFromIso(asAt);
  const [assets, categories, accDep] = await Promise.all([
    db.fixedAsset.findMany({
      where: { purchaseDate: { lte: at }, OR: [{ status: 'active' }, { disposedOn: { gt: at } }] },
      include: assetInclude,
      orderBy: [{ purchaseDate: 'asc' }, { number: 'asc' }],
    }),
    db.assetCategory.findMany({ include: { account: { select: { id: true, code: true, name: true } } }, orderBy: { name: 'asc' } }),
    db.ledgerAccount.findFirst({ where: { systemKey: 'accumulated_depreciation' }, select: { id: true } }),
  ]);
  const accountIds = [...new Set(categories.map((c) => c.accountId)), ...(accDep ? [accDep.id] : [])];
  const balances = await accountBalances(db, accountIds, asAt);
  const totals = { cost: ZERO, accumulated: ZERO };
  const out: AssetRegisterDto['categories'] = [];
  for (const c of categories) {
    const list = assets.filter((a) => a.categoryId === c.id);
    if (!list.length) continue;
    const rows = list.map((a) => {
      const accumulated = accumulatedAt(a, month);
      return { a, accumulated };
    });
    const cost = rows.reduce((s, r) => s.plus(D(r.a.cost)), ZERO);
    const accumulated = rows.reduce((s, r) => s.plus(r.accumulated), ZERO);
    totals.cost = totals.cost.plus(cost);
    totals.accumulated = totals.accumulated.plus(accumulated);
    out.push({
      categoryId: c.id,
      categoryName: c.name,
      accountLabel: label(c.account),
      assets: rows.map(({ a, accumulated: acc }) => ({
        id: a.id,
        number: a.number,
        name: a.name,
        tag: a.tag,
        purchaseDate: isoDateOnly(a.purchaseDate),
        cost: decimalString(a.cost),
        accumulated: decimalString(acc),
        bookValue: decimalString(D(a.cost).minus(acc)),
      })),
      cost: decimalString(cost),
      accumulated: decimalString(accumulated),
      bookValue: decimalString(cost.minus(accumulated)),
    });
  }
  const ledgerCost = [...new Set(categories.map((c) => c.accountId))].reduce((s, id) => s.plus(balances.get(id) ?? ZERO), ZERO);
  const ledgerAcc = accDep ? (balances.get(accDep.id) ?? ZERO).neg() : ZERO;
  return {
    asAt,
    categories: out,
    totals: { cost: decimalString(totals.cost), accumulated: decimalString(totals.accumulated), bookValue: decimalString(totals.cost.minus(totals.accumulated)) },
    checks: [
      { label: 'Cost agrees with the asset accounts in the books', ok: totals.cost.eq(ledgerCost), detail: `Books: ${ledgerCost.toFixed(2)}. A difference means something posted to an asset account is not in the register yet.` },
      { label: 'Depreciation agrees with Accumulated depreciation in the books', ok: totals.accumulated.eq(ledgerAcc), detail: `Books: ${ledgerAcc.toFixed(2)}` },
    ],
  };
}

booksAssetsRouter.get('/assets-register', async (req, res) => {
  const q = parse(assetRegisterQuerySchema, req.query);
  ok(res, await assetRegister(prisma, q.asAt ?? today()));
});

export async function assetSchedule(db: Db, dateFrom: string, dateTo: string): Promise<AssetScheduleDto> {
  const from = dateFromIso(dateFrom);
  const to = dateFromIso(dateTo);
  const fromMonth = monthOf(dateFrom);
  const toMonth = monthOf(dateTo);
  const prevMonth = monthFromIndex(monthIndex(fromMonth) - 1);
  const assets = await db.fixedAsset.findMany({
    where: { purchaseDate: { lte: to }, OR: [{ status: 'active' }, { disposedOn: { gte: from } }] },
    include: assetInclude,
  });
  const blank = () => ({ costOpening: ZERO, additions: ZERO, disposals: ZERO, depOpening: ZERO, charge: ZERO, depDisposals: ZERO });
  const groups = new Map<string, ReturnType<typeof blank>>();
  for (const a of assets) {
    const g = groups.get(a.category.name) ?? blank();
    const heldAtStart = a.purchaseDate < from;
    if (heldAtStart) {
      g.costOpening = g.costOpening.plus(D(a.cost));
      g.depOpening = g.depOpening.plus(accumulatedAt(a, prevMonth));
    } else {
      g.additions = g.additions.plus(D(a.cost));
      g.charge = g.charge.plus(D(a.openingAccumulated));
    }
    g.charge = g.charge.plus(
      a.depreciation.filter((c) => monthOf(c.month) >= fromMonth && monthOf(c.month) <= toMonth).reduce((s, c) => s.plus(D(c.amount)), ZERO),
    );
    if (a.disposedOn && a.disposedOn >= from && a.disposedOn <= to) {
      g.disposals = g.disposals.plus(D(a.cost));
      g.depDisposals = g.depDisposals.plus(accumulatedAt(a));
    }
    groups.set(a.category.name, g);
  }
  const row = (name: string, g: ReturnType<typeof blank>) => {
    const costClosing = g.costOpening.plus(g.additions).minus(g.disposals);
    const depClosing = g.depOpening.plus(g.charge).minus(g.depDisposals);
    return {
      categoryName: name,
      costOpening: decimalString(g.costOpening),
      additions: decimalString(g.additions),
      disposals: decimalString(g.disposals),
      costClosing: decimalString(costClosing),
      depOpening: decimalString(g.depOpening),
      charge: decimalString(g.charge),
      depDisposals: decimalString(g.depDisposals),
      depClosing: decimalString(depClosing),
      nbvOpening: decimalString(g.costOpening.minus(g.depOpening)),
      nbvClosing: decimalString(costClosing.minus(depClosing)),
    };
  };
  const sum = blank();
  for (const g of groups.values()) for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] = sum[k].plus(g[k]);
  return {
    dateFrom,
    dateTo,
    rows: [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([n, g]) => row(n, g)),
    totals: row('Total', sum),
  };
}

booksAssetsRouter.get('/assets-schedule', async (req, res) => {
  const q = parse(assetScheduleQuerySchema, req.query);
  if (q.dateFrom > q.dateTo) throw invalidState('The start date is after the end date.');
  ok(res, await assetSchedule(prisma, q.dateFrom, q.dateTo));
});

booksAssetsRouter.get('/assets-register/pdf', async (req, res) => {
  const q = parse(assetRegisterQuerySchema, req.query);
  const r = await assetRegister(prisma, q.asAt ?? today());
  const printable: LedgerPrintable = {
    title: 'Fixed Asset Register',
    subtitle: `As at ${longDate(r.asAt)}`,
    meta: [['As at', longDate(r.asAt)], ['Currency', 'GHS']],
    landscape: true,
    columns: [
      { label: 'Number', align: 'left', weight: 1.5 },
      { label: 'Asset', align: 'left', weight: 4 },
      { label: 'Tag', align: 'left', weight: 1.5 },
      { label: 'Bought', align: 'left', weight: 1.5 },
      { label: 'Cost', align: 'right', weight: 2 },
      { label: 'Depreciation', align: 'right', weight: 2 },
      { label: 'Book value', align: 'right', weight: 2 },
    ],
    rows: [
      ...r.categories.flatMap((c) => [
        { cells: [c.categoryName, c.accountLabel, '', '', '', '', ''], style: 'heading' as const },
        ...c.assets.map((a) => ({ cells: [a.number, a.name, a.tag ?? '', a.purchaseDate, printAmount(a.cost), printAmount(a.accumulated), printAmount(a.bookValue)], style: 'line' as const })),
        { cells: ['', `Total ${c.categoryName}`, '', '', printAmount(c.cost), printAmount(c.accumulated), printAmount(c.bookValue)], style: 'subtotal' as const },
      ]),
      { cells: ['', 'Total', '', '', printAmount(r.totals.cost), printAmount(r.totals.accumulated), printAmount(r.totals.bookValue)], style: 'total' },
    ],
    notes: r.checks.map((c) => `${c.ok ? '✓' : '✗'} ${c.label}. ${c.detail}`),
  };
  const pdf = await renderLedgerPdf(printable, await pdfCompany('Fixed Asset Register'));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Fixed-asset-register-${r.asAt}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});

booksAssetsRouter.get('/assets-schedule/pdf', async (req, res) => {
  const q = parse(assetScheduleQuerySchema, req.query);
  const s = await assetSchedule(prisma, q.dateFrom, q.dateTo);
  const cell = (r: AssetScheduleDto['rows'][number]) => [
    r.categoryName,
    printAmount(r.costOpening),
    printAmount(r.additions),
    printAmount(r.disposals === '0.00' ? '0' : `-${r.disposals}`),
    printAmount(r.costClosing),
    printAmount(r.depOpening),
    printAmount(r.charge),
    printAmount(r.depDisposals === '0.00' ? '0' : `-${r.depDisposals}`),
    printAmount(r.depClosing),
    printAmount(r.nbvClosing),
  ];
  const printable: LedgerPrintable = {
    title: 'Fixed Asset Movement Schedule',
    subtitle: `${longDate(s.dateFrom)} to ${longDate(s.dateTo)}`,
    meta: [['Period', `${s.dateFrom} to ${s.dateTo}`], ['Currency', 'GHS']],
    landscape: true,
    columns: [
      { label: 'Category', align: 'left', weight: 3 },
      { label: 'Cost b/f', align: 'right', weight: 1.6 },
      { label: 'Additions', align: 'right', weight: 1.6 },
      { label: 'Disposals', align: 'right', weight: 1.6 },
      { label: 'Cost c/f', align: 'right', weight: 1.6 },
      { label: 'Dep. b/f', align: 'right', weight: 1.6 },
      { label: 'Charge', align: 'right', weight: 1.6 },
      { label: 'On disposals', align: 'right', weight: 1.6 },
      { label: 'Dep. c/f', align: 'right', weight: 1.6 },
      { label: 'Book value', align: 'right', weight: 1.6 },
    ],
    rows: [...s.rows.map((r) => ({ cells: cell(r), style: 'line' as const })), { cells: cell(s.totals), style: 'total' }],
    notes: ['Charge includes depreciation brought in with assets added during the period.'],
  };
  const pdf = await renderLedgerPdf(printable, await pdfCompany('Fixed Asset Movement Schedule'));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Fixed-asset-schedule-${s.dateFrom}-${s.dateTo}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});
