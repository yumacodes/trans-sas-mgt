import { z } from 'zod';
import { toDecimal } from '../money';
import { booleanQuery, isoDate, moneyString, optionalText, requiredText, uuid } from './common';
import type { StatementCheckDto } from './ledger';

/**
 * Finance phase 3: supplier bills and payments, ageing and party statements, bank
 * reconciliation and the fixed asset register. All of it is kept by the Account Officer
 * only, behind the same rule as the rest of the books.
 */

const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Choose a currency.');

/** A quantity above zero, up to three decimals. */
const quantity = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,3})?$/.test(v) && toDecimal(v).gt(0), 'Enter a quantity above zero.');

/** An amount that may be negative (money out of a bank account). */
export const signedMoneyString = (label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(/,/g, ''))
    .refine((v) => /^-?\d+(\.\d{1,2})?$/.test(v), `${label} must be a valid amount.`);

const percent = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim() || '0')
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && toDecimal(v).lte(100), 'Enter a rate from 0 to 100.');

const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(200).optional(),
};

// ── Ageing ───────────────────────────────────────────────────────────────────

export const AGEING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'over_90'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];
export const AGEING_BUCKET_LABELS: Record<AgeingBucket, string> = {
  current: 'Not yet due',
  d1_30: '1–30 days',
  d31_60: '31–60 days',
  d61_90: '61–90 days',
  over_90: 'Over 90 days',
};

/** The bucket for a number of days past the due date (zero or less: not yet due). */
export function ageingBucket(daysOverdue: number): AgeingBucket {
  if (daysOverdue <= 0) return 'current';
  if (daysOverdue <= 30) return 'd1_30';
  if (daysOverdue <= 60) return 'd31_60';
  if (daysOverdue <= 90) return 'd61_90';
  return 'over_90';
}

export const PARTY_KINDS = ['client', 'supplier'] as const;
export type PartyKind = (typeof PARTY_KINDS)[number];

export const ageingQuerySchema = z.object({ asAt: isoDate.optional() });

export interface AgeingRowDto {
  partyId: string;
  partyName: string;
  buckets: Record<AgeingBucket, string>;
  /**
   * Payables: received but not billed, journals, and credit not yet set against a bill.
   * Receivables: opening balances and journals not tied to a sale.
   */
  other: string;
  total: string;
}

export interface AgeingDto {
  kind: PartyKind;
  asAt: string;
  rows: AgeingRowDto[];
  totals: { buckets: Record<AgeingBucket, string>; other: string; total: string };
  otherLabel: string;
  checks: StatementCheckDto[];
  notes: string[];
}

export interface AgeingDocumentDto {
  id: string;
  number: string;
  reference: string | null;
  date: string;
  dueDate: string;
  daysOverdue: number;
  bucket: AgeingBucket;
  currency: string;
  total: string;
  balance: string;
  /** The balance in cedis, as carried in the books. */
  baseBalance: string;
}

export interface AgeingDetailDto {
  kind: PartyKind;
  partyId: string;
  partyName: string;
  asAt: string;
  documents: AgeingDocumentDto[];
  other: string;
  total: string;
}

// ── Party statements ─────────────────────────────────────────────────────────

export const partyStatementQuerySchema = z.object({
  kind: z.enum(PARTY_KINDS),
  partyId: uuid,
  dateFrom: isoDate,
  dateTo: isoDate,
});
export type PartyStatementQuery = z.infer<typeof partyStatementQuerySchema>;

export const partyStatementEmailSchema = partyStatementQuerySchema.extend({
  to: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  message: optionalText(2000),
});
export type PartyStatementEmailInput = z.input<typeof partyStatementEmailSchema>;

export interface PartyStatementLineDto {
  date: string;
  entryId: string;
  number: string;
  reference: string | null;
  memo: string;
  /** Raises what they owe us (client) or what we owe them (supplier). */
  charge: string;
  /** Lowers it: payments and credits. */
  credit: string;
  balance: string;
}

export interface PartyStatementDto {
  kind: PartyKind;
  party: { id: string; code: string; name: string; email: string | null; address: string | null };
  dateFrom: string;
  dateTo: string;
  /** The statement's currency: the party's own when all its entries share one, else cedis. */
  currency: string;
  opening: string;
  lines: PartyStatementLineDto[];
  closing: string;
  ageing: Record<AgeingBucket, string> & { other: string };
}

// ── Supplier bills ───────────────────────────────────────────────────────────

export const SUPPLIER_BILL_STATUSES = ['draft', 'approved', 'part_paid', 'paid', 'void'] as const;
export type SupplierBillStatus = (typeof SUPPLIER_BILL_STATUSES)[number];
export const SUPPLIER_BILL_STATUS_LABELS: Record<SupplierBillStatus, string> = {
  draft: 'Draft',
  approved: 'Approved',
  part_paid: 'Part paid',
  paid: 'Paid',
  void: 'Void',
};
/** Bills that still count as owed. */
export const SUPPLIER_BILL_OPEN_STATUSES = ['approved', 'part_paid'] as const;

export const BILL_LINE_KINDS = ['goods', 'other'] as const;
export type BillLineKind = (typeof BILL_LINE_KINDS)[number];

export const supplierBillLineInputSchema = z.object({
  kind: z.enum(BILL_LINE_KINDS),
  purchaseItemId: uuid.nullable().optional(),
  accountId: uuid.nullable().optional(),
  description: requiredText('Description', 300),
  quantity,
  unitPrice: moneyString('Unit price'),
});
export type SupplierBillLineInput = z.input<typeof supplierBillLineInputSchema>;

export const supplierBillInputSchema = z
  .object({
    supplierId: uuid,
    supplierInvoiceNo: requiredText('Supplier invoice number', 60),
    purchaseId: uuid.nullable().optional(),
    branchId: uuid.nullable().optional(),
    billDate: isoDate,
    /** Empty: the bill date plus the supplier's payment terms. */
    dueDate: isoDate.nullable().optional().or(z.literal('').transform(() => null)),
    currency,
    taxRate: percent,
    notes: optionalText(1000),
    lines: z.array(supplierBillLineInputSchema).min(1, 'Add at least one line.').max(100, 'Use 100 lines or fewer.'),
  })
  .superRefine((v, ctx) => {
    v.lines.forEach((l, i) => {
      if (l.kind === 'goods' && (!l.purchaseItemId || !v.purchaseId)) {
        ctx.addIssue({ code: 'custom', path: ['lines', i, 'purchaseItemId'], message: 'Goods lines come from a purchase.' });
      }
      if (l.kind === 'other' && !l.accountId) {
        ctx.addIssue({ code: 'custom', path: ['lines', i, 'accountId'], message: 'Choose the account.' });
      }
    });
    if (v.dueDate && v.dueDate < v.billDate) {
      ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'The due date can’t be before the bill date.' });
    }
  });
export type SupplierBillInput = z.input<typeof supplierBillInputSchema>;

export const supplierBillListQuerySchema = z.object({
  ...pageQuery,
  status: z.enum(SUPPLIER_BILL_STATUSES).optional(),
  supplierId: uuid.optional(),
  /** Approved or part paid, past the due date. */
  overdue: booleanQuery,
  /** Approved or part paid. */
  open: booleanQuery,
});

export const voidReasonSchema = z.object({ reason: requiredText('Reason', 300) });

export interface SupplierBillLineDto {
  id: string;
  lineNo: number;
  kind: BillLineKind;
  purchaseItemId: string | null;
  accountId: string | null;
  accountLabel: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  amount: string;
}

export interface SupplierBillAllocationDto {
  id: string;
  paymentId: string | null;
  paymentNumber: string | null;
  date: string;
  amount: string;
}

export interface SupplierBillDto {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  supplierInvoiceNo: string;
  purchaseId: string | null;
  purchaseNumber: string | null;
  branchId: string | null;
  billDate: string;
  dueDate: string;
  daysOverdue: number;
  currency: string;
  taxRate: string;
  subtotal: string;
  taxAmount: string;
  total: string;
  amountPaid: string;
  balance: string;
  baseTotal: string;
  status: SupplierBillStatus;
  notes: string | null;
  lines: SupplierBillLineDto[];
  allocations: SupplierBillAllocationDto[];
  /** The journal entry the approval posted, if it posted one. */
  entryId: string | null;
  approvedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  createdAt: string;
}

/** What a purchase has received and not yet billed. */
export interface BillableGoodsDto {
  purchaseId: string;
  number: string;
  supplierId: string;
  currency: string;
  taxRate: string;
  branchId: string;
  items: {
    purchaseItemId: string;
    name: string;
    unit: string;
    ordered: string;
    received: string;
    billed: string;
    unbilled: string;
    unitCost: string;
  }[];
}

// ── Supplier payments ────────────────────────────────────────────────────────

export const SUPPLIER_PAYMENT_STATUSES = ['posted', 'void'] as const;
export type SupplierPaymentStatus = (typeof SUPPLIER_PAYMENT_STATUSES)[number];

export const allocationInputSchema = z.object({ billId: uuid, amount: moneyString('Amount', { allowZero: false }) });

export const supplierPaymentInputSchema = z
  .object({
    supplierId: uuid,
    paymentDate: isoDate,
    accountId: uuid,
    currency,
    amount: moneyString('Amount', { allowZero: false }),
    reference: optionalText(100),
    notes: optionalText(1000),
    allocations: z.array(allocationInputSchema).max(200).default([]),
  })
  .superRefine((v, ctx) => {
    const allocated = v.allocations.reduce((s, a) => s.plus(toDecimal(a.amount)), toDecimal(0));
    if (allocated.gt(toDecimal(v.amount))) {
      ctx.addIssue({ code: 'custom', path: ['allocations'], message: `The bills ticked come to ${allocated.toFixed(2)}, more than the payment.` });
    }
    if (new Set(v.allocations.map((a) => a.billId)).size !== v.allocations.length) {
      ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'A bill appears twice.' });
    }
  });
export type SupplierPaymentInput = z.input<typeof supplierPaymentInputSchema>;

/** Set credit already on the supplier's account against a bill. */
export const applyCreditSchema = z.object({
  /** The payment with money left over; empty for earlier credit on the account (cedis only). */
  paymentId: uuid.nullable(),
  amount: moneyString('Amount', { allowZero: false }),
  date: isoDate,
});
export type ApplyCreditInput = z.input<typeof applyCreditSchema>;

export const supplierPaymentListQuerySchema = z.object({
  ...pageQuery,
  supplierId: uuid.optional(),
  status: z.enum(SUPPLIER_PAYMENT_STATUSES).optional(),
});

export interface SupplierPaymentDto {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  paymentDate: string;
  accountId: string;
  accountLabel: string;
  currency: string;
  amount: string;
  allocated: string;
  unallocated: string;
  reference: string | null;
  notes: string | null;
  status: SupplierPaymentStatus;
  voidReason: string | null;
  allocations: { id: string; billId: string; billNumber: string; supplierInvoiceNo: string; date: string; amount: string }[];
  entryId: string | null;
  createdAt: string;
}

/** Credit a supplier has that can be set against a bill. */
export interface SupplierCreditDto {
  payments: { id: string; number: string; date: string; currency: string; unallocated: string }[];
  /** Credit in the books not tied to a payment record (earlier journals, opening balances), cedis. */
  accountCredit: string;
}

// ── Bank reconciliation ──────────────────────────────────────────────────────

export const BANK_DATE_FORMATS = ['dmy', 'mdy', 'ymd'] as const;
export type BankDateFormat = (typeof BANK_DATE_FORMATS)[number];
export const BANK_DATE_FORMAT_LABELS: Record<BankDateFormat, string> = {
  dmy: 'Day/Month/Year (31/01/2026)',
  mdy: 'Month/Day/Year (01/31/2026)',
  ymd: 'Year-Month-Day (2026-01-31)',
};

/** Which column of a statement file holds what, by header text. */
export const bankLayoutSchema = z.object({
  date: z.string().trim().min(1, 'Choose the date column.'),
  description: z.string().trim().min(1, 'Choose the description column.'),
  reference: z.string().trim().nullable().optional(),
  /** single: one signed amount column; split: separate money-in and money-out columns. */
  amountMode: z.enum(['single', 'split']),
  amount: z.string().trim().nullable().optional(),
  moneyIn: z.string().trim().nullable().optional(),
  moneyOut: z.string().trim().nullable().optional(),
  balance: z.string().trim().nullable().optional(),
  dateFormat: z.enum(BANK_DATE_FORMATS),
  /** Single amount column where money out is positive. */
  invert: z.boolean().default(false),
});
export type BankLayout = z.infer<typeof bankLayoutSchema>;

export const bankImportSchema = z.object({
  accountId: uuid,
  fileName: requiredText('File name', 200),
  layout: bankLayoutSchema,
  rows: z
    .array(
      z.object({
        date: isoDate,
        description: z.string().trim().max(500),
        reference: z.string().trim().max(200).nullable().optional(),
        amount: signedMoneyString('Amount'),
        balance: signedMoneyString('Balance').nullable().optional(),
      }),
    )
    .min(1, 'The file has no statement lines.')
    .max(5000, 'Import 5,000 lines or fewer at a time.'),
});
export type BankImportInput = z.input<typeof bankImportSchema>;

export const bankMatchSchema = z.object({
  accountId: uuid,
  statementLineIds: z.array(uuid).min(1, 'Choose at least one statement line.').max(200),
  journalLineIds: z.array(uuid).min(1, 'Choose at least one book line.').max(200),
});
export type BankMatchInput = z.input<typeof bankMatchSchema>;

export const bankAcceptSchema = z.object({
  accountId: uuid,
  pairs: z.array(z.object({ statementLineId: uuid, journalLineId: uuid })).min(1).max(1000),
});

/** Post an unmatched statement line (a bank charge, say) as an entry, and match it. */
export const bankPostSchema = z.object({
  statementLineId: uuid,
  accountId: uuid,
  memo: requiredText('Description', 300),
  branchId: uuid.nullable().optional(),
});
export type BankPostInput = z.input<typeof bankPostSchema>;

export const bankReconcileSchema = z.object({
  accountId: uuid,
  date: isoDate,
  statementBalance: signedMoneyString('Statement balance'),
});
export type BankReconcileInput = z.input<typeof bankReconcileSchema>;

export const bankWorkspaceQuerySchema = z.object({ dateTo: isoDate.optional(), showMatched: booleanQuery });

export const cashCountSchema = z.object({
  accountId: uuid,
  date: isoDate,
  counted: moneyString('Cash counted'),
  reason: requiredText('Reason', 300),
});
export type CashCountInput = z.input<typeof cashCountSchema>;

export interface BankAccountSummaryDto {
  accountId: string;
  code: string;
  name: string;
  bookBalance: string;
  lastStatementDate: string | null;
  lastStatementBalance: string | null;
  unmatchedStatementLines: number;
  unmatchedBookLines: number;
  lastReconciledDate: string | null;
}

export interface BankStatementLineDto {
  id: string;
  date: string;
  description: string;
  reference: string | null;
  amount: string;
  balance: string | null;
  matchId: string | null;
  /** Matched and on or before a finished reconciliation: can't be unmatched. */
  locked: boolean;
}

export interface BankBookLineDto {
  id: string;
  entryId: string;
  number: string;
  date: string;
  memo: string;
  reference: string | null;
  /** Money in positive, money out negative. */
  amount: string;
  matchId: string | null;
  locked: boolean;
}

export interface BankSuggestionDto {
  statementLineId: string;
  journalLineId: string;
  /** Higher is surer: same amount, close date, matching reference. */
  score: number;
}

export interface BankReconciliationDto {
  id: string;
  accountId: string;
  date: string;
  statementBalance: string;
  bookBalance: string;
  unpresented: string;
  uncleared: string;
  doneAt: string;
  doneBy: string | null;
  reopenedAt: string | null;
  reopenReason: string | null;
}

export interface BankWorkspaceDto {
  account: BankAccountSummaryDto;
  statementLines: BankStatementLineDto[];
  bookLines: BankBookLineDto[];
  suggestions: BankSuggestionDto[];
  layout: BankLayout | null;
  reconciliations: BankReconciliationDto[];
}

/** The reconciliation as at a date, worked out live. */
export interface BankReconciliationPreviewDto {
  accountId: string;
  date: string;
  statementBalance: string | null;
  bookBalance: string;
  /** Book lines on or before the date not yet through the bank. */
  unpresented: BankBookLineDto[];
  unpresentedTotal: string;
  /** Statement lines on or before the date not yet in the books. */
  uncleared: BankStatementLineDto[];
  unclearedTotal: string;
  /** Statement balance − uncleared + unpresented; must equal the book balance. */
  adjustedBalance: string | null;
  difference: string | null;
  done: BankReconciliationDto | null;
}

// ── Fixed assets ─────────────────────────────────────────────────────────────

export const ASSET_METHODS = ['straight_line', 'reducing_balance'] as const;
export type AssetMethod = (typeof ASSET_METHODS)[number];
export const ASSET_METHOD_LABELS: Record<AssetMethod, string> = {
  straight_line: 'Straight line',
  reducing_balance: 'Reducing balance',
};

const lifeMonths = z.coerce.number().int('Whole months only.').min(1, 'At least one month.').max(600, 'At most 50 years.');
const optionalPercent = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim()))
  .refine((v) => v === null || (/^\d+(\.\d{1,2})?$/.test(v) && toDecimal(v).gt(0) && toDecimal(v).lte(100)), 'Enter a rate above 0 and up to 100.');

export const assetCategoryInputSchema = z
  .object({
    name: requiredText('Name', 100),
    accountId: uuid,
    expenseAccountId: uuid,
    lifeMonths,
    method: z.enum(ASSET_METHODS),
    ratePercent: optionalPercent,
  })
  .refine((v) => v.method !== 'reducing_balance' || v.ratePercent, { path: ['ratePercent'], message: 'Enter the yearly rate.' });
export type AssetCategoryInput = z.input<typeof assetCategoryInputSchema>;

export const fixedAssetInputSchema = z
  .object({
    name: requiredText('Name', 200),
    tag: optionalText(60),
    categoryId: uuid,
    branchId: uuid.nullable().optional(),
    supplierId: uuid.nullable().optional(),
    purchaseDate: isoDate,
    cost: moneyString('Cost', { allowZero: false }),
    residualValue: moneyString('Residual value').default('0'),
    lifeMonths,
    method: z.enum(ASSET_METHODS),
    ratePercent: optionalPercent,
    /** Depreciation charged before the books started. */
    openingAccumulated: moneyString('Depreciation to the books start').default('0'),
    sourceLineId: uuid.nullable().optional(),
    notes: optionalText(1000),
  })
  .superRefine((v, ctx) => {
    if (toDecimal(v.residualValue).gte(toDecimal(v.cost))) {
      ctx.addIssue({ code: 'custom', path: ['residualValue'], message: 'The residual value must be below the cost.' });
    }
    if (toDecimal(v.openingAccumulated).gt(toDecimal(v.cost).minus(toDecimal(v.residualValue)))) {
      ctx.addIssue({ code: 'custom', path: ['openingAccumulated'], message: 'More than the cost less the residual value.' });
    }
    if (v.method === 'reducing_balance' && !v.ratePercent) {
      ctx.addIssue({ code: 'custom', path: ['ratePercent'], message: 'Enter the yearly rate.' });
    }
  });
export type FixedAssetInput = z.input<typeof fixedAssetInputSchema>;

export const assetDisposeSchema = z
  .object({
    date: isoDate,
    proceeds: moneyString('Proceeds').default('0'),
    proceedsAccountId: uuid.nullable().optional(),
    note: requiredText('What happened to it', 300),
  })
  .refine((v) => toDecimal(v.proceeds).isZero() || v.proceedsAccountId, {
    path: ['proceedsAccountId'],
    message: 'Choose the account the money went into.',
  });
export type AssetDisposeInput = z.input<typeof assetDisposeSchema>;

/** A month as YYYY-MM. */
export const monthString = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month.');
export const depreciationRunSchema = z.object({ month: monthString });

export const ignoreLineSchema = z.object({ journalLineId: uuid, reason: requiredText('Reason', 300) });

export const assetRegisterQuerySchema = z.object({ asAt: isoDate.optional() });
export const assetScheduleQuerySchema = z.object({ dateFrom: isoDate, dateTo: isoDate });

export interface AssetCategoryDto {
  id: string;
  name: string;
  accountId: string;
  accountLabel: string;
  expenseAccountId: string;
  expenseAccountLabel: string;
  lifeMonths: number;
  method: AssetMethod;
  ratePercent: string | null;
  isActive: boolean;
  assetCount: number;
}

export interface FixedAssetDto {
  id: string;
  number: string;
  name: string;
  tag: string | null;
  categoryId: string;
  categoryName: string;
  accountLabel: string;
  branchId: string | null;
  branchName: string | null;
  supplierId: string | null;
  supplierName: string | null;
  purchaseDate: string;
  cost: string;
  residualValue: string;
  lifeMonths: number;
  method: AssetMethod;
  ratePercent: string | null;
  openingAccumulated: string;
  /** Opening plus everything charged since. */
  accumulated: string;
  bookValue: string;
  /** The next month's charge while it still depreciates. */
  monthlyCharge: string;
  /** Last month charged, YYYY-MM. */
  depreciatedTo: string | null;
  sourceLineId: string | null;
  status: 'active' | 'disposed';
  disposedOn: string | null;
  proceeds: string | null;
  disposalEntryId: string | null;
  disposalNote: string | null;
  notes: string | null;
  charges: { month: string; amount: string; runId: string | null }[];
  createdAt: string;
}

/** A posted debit on an asset account not yet covered by assets in the register. */
export interface UnregisteredLineDto {
  journalLineId: string;
  entryId: string;
  number: string;
  date: string;
  memo: string;
  accountId: string;
  accountLabel: string;
  supplierId: string | null;
  amount: string;
  /** Cost of the assets already registered from this line. */
  registered: string;
}

export interface DepreciationRunDto {
  id: string;
  month: string;
  total: string;
  entryId: string | null;
  entryNumber: string | null;
  assets: number;
  /** Prepaid expenses charged in the same run. */
  prepaid: string;
  createdAt: string;
  /** Only the latest run can be undone. */
  canUndo: boolean;
}

export interface DepreciationPreviewDto {
  month: string;
  /** The month a run must be for next (runs go in order). */
  nextMonth: string;
  alreadyRun: boolean;
  lines: { assetId: string; number: string; name: string; categoryName: string; amount: string }[];
  byCategory: { categoryName: string; expenseAccountLabel: string; amount: string }[];
  total: string;
  /** Prepaid expenses (rent, insurance) charged by the same run. */
  prepayments: { expenseId: string; number: string; category: string; accountLabel: string; months: string[]; amount: string }[];
  prepaymentTotal: string;
  /** Every prepaid record still being spread. */
  prepaidSchedule: { expenseId: string; number: string; category: string; periodFrom: string; periodTo: string; total: string; charged: string; remaining: string }[];
}

export interface AssetRegisterDto {
  asAt: string;
  categories: {
    categoryId: string;
    categoryName: string;
    accountLabel: string;
    assets: { id: string; number: string; name: string; tag: string | null; purchaseDate: string; cost: string; accumulated: string; bookValue: string }[];
    cost: string;
    accumulated: string;
    bookValue: string;
  }[];
  totals: { cost: string; accumulated: string; bookValue: string };
  checks: StatementCheckDto[];
}

export interface AssetScheduleDto {
  dateFrom: string;
  dateTo: string;
  rows: {
    categoryName: string;
    costOpening: string;
    additions: string;
    disposals: string;
    costClosing: string;
    depOpening: string;
    charge: string;
    depDisposals: string;
    depClosing: string;
    nbvOpening: string;
    nbvClosing: string;
  }[];
  totals: AssetScheduleDto['rows'][number];
}
