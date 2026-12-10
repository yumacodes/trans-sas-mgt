import { z } from 'zod';
import { toDecimal } from '../money';
import { isoDate, listQuerySchema, optionalMoneyString, optionalText, requiredText, uuid } from './common';
import { PAYMENT_METHODS, type PaymentMethod } from './expense';

/**
 * The general ledger: double-entry books kept by the Account Officer.
 *
 * Most entries are written by the system itself, in the same database transaction as the
 * event that causes them (a sale confirmed, a payment posted, goods received, an expense
 * approved, stock moved). The Account Officer adds manual journals for what the system
 * cannot know: salaries, statutory payments, rent, capital, loans, supplier payments.
 *
 * Amounts in the books are in the base currency (GHS). A foreign-currency record keeps its
 * original amounts beside the converted ones and is held until a rate for its date exists.
 * Posted entries are never edited: a mistake is corrected with a reversing entry.
 */

export const LEDGER_BASE_CURRENCY = 'GHS';

export const LEDGER_ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'cost_of_sales', 'expense'] as const;
export type LedgerAccountType = (typeof LEDGER_ACCOUNT_TYPES)[number];
export const LEDGER_ACCOUNT_TYPE_LABELS: Record<LedgerAccountType, string> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  cost_of_sales: 'Cost of sales',
  expense: 'Expenses',
};
/** Accounts whose balance is normally a debit. The rest are normally credits. */
export const DEBIT_NORMAL_TYPES: readonly LedgerAccountType[] = ['asset', 'cost_of_sales', 'expense'];
/** Which statement the account's balance belongs to. */
export const statementFor = (type: LedgerAccountType): 'balance_sheet' | 'income_statement' =>
  type === 'asset' || type === 'liability' || type === 'equity' ? 'balance_sheet' : 'income_statement';

/** Account code ranges: 1 assets, 2 liabilities, 3 equity, 4 income, 5 cost of sales, 6 expenses. */
export const LEDGER_CODE_PREFIX: Record<LedgerAccountType, string> = {
  asset: '1',
  liability: '2',
  equity: '3',
  income: '4',
  cost_of_sales: '5',
  expense: '6',
};

export const LEDGER_GROUPS = [
  'non_current_asset',
  'current_asset',
  'bank_cash',
  'non_current_liability',
  'current_liability',
  'equity',
  'income',
  'cost_of_sales',
  'expense',
] as const;
export type LedgerGroup = (typeof LEDGER_GROUPS)[number];
export const LEDGER_GROUP_LABELS: Record<LedgerGroup, string> = {
  non_current_asset: 'Non-current assets',
  current_asset: 'Current assets',
  bank_cash: 'Cash & cash equivalents',
  non_current_liability: 'Non-current liabilities',
  current_liability: 'Current liabilities',
  equity: 'Equity',
  income: 'Income',
  cost_of_sales: 'Cost of sales',
  expense: 'Expenses',
};
export const LEDGER_GROUPS_BY_TYPE: Record<LedgerAccountType, readonly LedgerGroup[]> = {
  asset: ['non_current_asset', 'current_asset', 'bank_cash'],
  liability: ['non_current_liability', 'current_liability'],
  equity: ['equity'],
  income: ['income'],
  cost_of_sales: ['cost_of_sales'],
  expense: ['expense'],
};

/** Accounts the automatic postings rely on. They can be renamed but not deactivated. */
export const LEDGER_SYSTEM_KEYS = [
  'receivables',
  'inventory',
  'stock_in_transit',
  'input_tax',
  'payables',
  'tax_payable',
  'opening_balance_equity',
  'retained_earnings',
  'sales',
  'cost_of_sales',
  'stock_adjustments',
  'unallocated_expense',
] as const;
export type LedgerSystemKey = (typeof LEDGER_SYSTEM_KEYS)[number];

export const JOURNAL_SOURCES = ['manual', 'opening_balance', 'sale', 'payment', 'expense', 'stock', 'reversal'] as const;
export type JournalSource = (typeof JOURNAL_SOURCES)[number];
export const JOURNAL_SOURCE_LABELS: Record<JournalSource, string> = {
  manual: 'Manual journal',
  opening_balance: 'Opening balances',
  sale: 'Sale',
  payment: 'Payment',
  expense: 'Expense',
  stock: 'Stock',
  reversal: 'Reversal',
};

/**
 * draft: a manual journal being prepared; not in the books.
 * held: written by the system but waiting for something (an exchange rate, a stock cost)
 *   before it can count; not in the books, listed under Exceptions.
 * posted: in the books, and can no longer change.
 */
export const JOURNAL_STATUSES = ['draft', 'held', 'posted'] as const;
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];
export const JOURNAL_STATUS_LABELS: Record<JournalStatus, string> = {
  draft: 'Draft',
  held: 'Held',
  posted: 'Posted',
};

export const JOURNAL_HELD_REASONS = ['missing_rate', 'missing_cost'] as const;
export type JournalHeldReason = (typeof JOURNAL_HELD_REASONS)[number];
export const JOURNAL_HELD_REASON_LABELS: Record<JournalHeldReason, string> = {
  missing_rate: 'No exchange rate for its date',
  missing_cost: 'The stock has no cost',
};

export const LEDGER_FOREIGN_CURRENCIES = ['USD', 'GBP'] as const;
export type LedgerForeignCurrency = (typeof LEDGER_FOREIGN_CURRENCIES)[number];

export const JOURNAL_MAX_LINES = 200;

// ── Inputs ──────────────────────────────────────────────────────────────────────

export const ledgerAccountInputSchema = z
  .object({
    code: z.string().trim().regex(/^\d{4}$/, 'Use a 4-digit code.'),
    name: requiredText('Name', 120),
    type: z.enum(LEDGER_ACCOUNT_TYPES),
    group: z.enum(LEDGER_GROUPS),
    isPosting: z.boolean().default(true),
    description: optionalText(500),
  })
  .refine((v) => v.code.startsWith(LEDGER_CODE_PREFIX[v.type]), {
    message: 'The code must start with the digit for its type (1 assets, 2 liabilities, 3 equity, 4 income, 5 cost of sales, 6 expenses).',
    path: ['code'],
  })
  .refine((v) => LEDGER_GROUPS_BY_TYPE[v.type].includes(v.group), {
    message: 'Choose a group that belongs to this type.',
    path: ['group'],
  });
export type LedgerAccountInput = z.input<typeof ledgerAccountInputSchema>;

export const ledgerAccountUpdateSchema = z.object({
  name: requiredText('Name', 120),
  description: optionalText(500),
  isActive: z.boolean(),
});
export type LedgerAccountUpdateInput = z.input<typeof ledgerAccountUpdateSchema>;

export const journalLineInputSchema = z.object({
  accountId: uuid,
  debit: optionalMoneyString('Debit'),
  credit: optionalMoneyString('Credit'),
  description: optionalText(300),
  branchId: uuid.nullable().optional(),
  clientId: uuid.nullable().optional(),
  supplierId: uuid.nullable().optional(),
});
export type JournalLineInput = z.input<typeof journalLineInputSchema>;

const positive = (v: string | null | undefined) => Boolean(v) && toDecimal(v).gt(0);

export const journalInputSchema = z
  .object({
    date: isoDate,
    memo: requiredText('Description', 300),
    reference: optionalText(100),
    lines: z
      .array(journalLineInputSchema)
      .min(2, 'A journal needs at least two lines.')
      .max(JOURNAL_MAX_LINES, `Use ${JOURNAL_MAX_LINES} lines or fewer.`),
    /** Opening balances, entered once as at the books start date. */
    openingBalance: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    v.lines.forEach((line, i) => {
      const d = positive(line.debit);
      const c = positive(line.credit);
      if (d === c) {
        ctx.addIssue({ code: 'custom', path: ['lines', i, 'debit'], message: 'Enter either a debit or a credit on each line.' });
      }
    });
    const debit = v.lines.reduce((s, l) => s.plus(toDecimal(l.debit ?? 0)), toDecimal(0));
    const credit = v.lines.reduce((s, l) => s.plus(toDecimal(l.credit ?? 0)), toDecimal(0));
    if (!debit.eq(credit)) {
      ctx.addIssue({
        code: 'custom',
        path: ['lines'],
        message: `Debits (${debit.toFixed(2)}) and credits (${credit.toFixed(2)}) must be equal.`,
      });
    }
  });
export type JournalInput = z.input<typeof journalInputSchema>;

export const journalReverseSchema = z.object({
  date: isoDate,
  reason: requiredText('Reason', 300),
});
export type JournalReverseInput = z.input<typeof journalReverseSchema>;

export const journalListQuerySchema = listQuerySchema.extend({
  source: z.enum(JOURNAL_SOURCES).optional(),
  status: z.enum(JOURNAL_STATUSES).optional(),
  accountId: uuid.optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
});
export type JournalListQuery = z.input<typeof journalListQuerySchema>;

export const generalLedgerQuerySchema = z.object({
  accountId: uuid,
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  branchId: uuid.optional(),
  clientId: uuid.optional(),
  supplierId: uuid.optional(),
});
export type GeneralLedgerQuery = z.input<typeof generalLedgerQuerySchema>;

export const trialBalanceQuerySchema = z.object({
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  branchId: uuid.optional(),
});
export type TrialBalanceQuery = z.input<typeof trialBalanceQuerySchema>;

export const fxRateInputSchema = z.object({
  currency: z.enum(LEDGER_FOREIGN_CURRENCIES),
  date: isoDate,
  /** Cedis for one unit of the currency. */
  rate: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d{1,6}(\.\d{1,6})?$/.test(v) && Number(v) > 0, 'Enter a rate greater than zero, up to 6 decimals.'),
});
export type FxRateInput = z.input<typeof fxRateInputSchema>;

export const ledgerSettingsInputSchema = z.object({
  booksStartDate: isoDate,
  methodAccounts: z.object(
    Object.fromEntries(PAYMENT_METHODS.map((m) => [m, uuid])) as Record<PaymentMethod, typeof uuid>,
  ),
});
export type LedgerSettingsInput = z.input<typeof ledgerSettingsInputSchema>;

export const resolveHeldSchema = z.object({
  /** For an entry held for a missing stock cost: the cost of one unit, in cedis. */
  unitCost: optionalMoneyString('Unit cost'),
});

export const reclassifyExpensesSchema = z.object({
  category: requiredText('Category', 100),
  accountId: uuid,
});
export type ReclassifyExpensesInput = z.input<typeof reclassifyExpensesSchema>;

// ── DTOs ────────────────────────────────────────────────────────────────────────

export interface LedgerAccountDto {
  id: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  group: LedgerGroup;
  isPosting: boolean;
  isActive: boolean;
  systemKey: LedgerSystemKey | null;
  description: string | null;
  /** Posted balance to date, debit positive. */
  balance: string;
  hasEntries: boolean;
}

export interface LedgerOptionDto {
  id: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  group: LedgerGroup;
}

export interface JournalLineDto {
  id: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
  txnDebit: string;
  txnCredit: string;
  description: string | null;
  branchId: string | null;
  branchName: string | null;
  clientId: string | null;
  clientName: string | null;
  supplierId: string | null;
  supplierName: string | null;
}

export interface JournalEntryDto {
  id: string;
  number: string;
  date: string;
  memo: string;
  reference: string | null;
  source: JournalSource;
  sourceType: string | null;
  sourceId: string | null;
  /** Where the record that caused this entry is shown in the app, if anywhere. */
  sourcePath: string | null;
  status: JournalStatus;
  heldReason: JournalHeldReason | null;
  currency: string;
  exchangeRate: string;
  total: string;
  lines: JournalLineDto[];
  createdBy: string | null;
  createdAt: string;
  postedAt: string | null;
  reverses: { id: string; number: string } | null;
  reversedBy: { id: string; number: string } | null;
  can: { edit: boolean; post: boolean; delete: boolean; reverse: boolean; resolve: boolean };
}

export interface GeneralLedgerRowDto {
  entryId: string;
  number: string;
  date: string;
  memo: string;
  description: string | null;
  source: JournalSource;
  sourcePath: string | null;
  counterparty: string | null;
  debit: string;
  credit: string;
  /** Running balance after this line, debit positive. */
  balance: string;
}

export interface GeneralLedgerDto {
  account: LedgerOptionDto;
  dateFrom: string | null;
  dateTo: string | null;
  opening: string;
  rows: GeneralLedgerRowDto[];
  totalDebit: string;
  totalCredit: string;
  closing: string;
  /** True when only the first rows are returned. */
  truncated: boolean;
}

export interface TrialBalanceRowDto {
  accountId: string;
  code: string;
  name: string;
  type: LedgerAccountType;
  group: LedgerGroup;
  debit: string;
  credit: string;
}

export interface TrialBalanceDto {
  dateFrom: string | null;
  dateTo: string | null;
  rows: TrialBalanceRowDto[];
  totalDebit: string;
  totalCredit: string;
  balanced: boolean;
}

export interface FxRateDto {
  id: string;
  currency: LedgerForeignCurrency;
  date: string;
  rate: string;
}

export interface LedgerSettingsDto {
  booksStartDate: string;
  methodAccounts: Record<PaymentMethod, string>;
  hasOpeningBalances: boolean;
}

export interface UnallocatedExpenseDto {
  category: string;
  count: number;
  amount: string;
}

export interface LedgerExceptionsDto {
  held: JournalEntryDto[];
  unallocated: UnallocatedExpenseDto[];
  /** Posted balance left on Stock in transit: transfers dispatched but not (fully) received. */
  inTransit: string;
}
