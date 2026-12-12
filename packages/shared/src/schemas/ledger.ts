import { z } from 'zod';
import { toDecimal } from '../money';
import { booleanQuery, isoDate, listQuerySchema, optionalMoneyString, optionalText, requiredText, uuid } from './common';
import { PAYMENT_METHODS, type PaymentMethod } from './expense';
import type { AgeingBucket } from './books';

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
  'income_tax',
  'corporate_tax_payable',
  'accumulated_depreciation',
  'bank_charges',
  'price_differences',
  'fx_differences',
  'cash_differences',
  'disposal_gain',
  'disposal_loss',
  'prepaid_expenses',
  'staff_loans',
  'salaries_expense',
  'ssnit_employer',
  'salaries_payable',
  'paye_payable',
  'ssnit_payable',
  'tier2_payable',
  'payroll_deductions',
] as const;
export type LedgerSystemKey = (typeof LEDGER_SYSTEM_KEYS)[number];

/** Where cash paid or received against an account appears in the Statement of Cash Flows. */
export const CASH_FLOW_CLASSES = ['operating', 'investing', 'financing'] as const;
export type CashFlowClass = (typeof CASH_FLOW_CLASSES)[number];
export const CASH_FLOW_CLASS_LABELS: Record<CashFlowClass, string> = {
  operating: 'Operating activities',
  investing: 'Investing activities',
  financing: 'Financing activities',
};
/** The class a new account starts with, from its group. */
export const defaultCashFlowClass = (group: LedgerGroup): CashFlowClass =>
  group === 'non_current_asset' ? 'investing' : group === 'non_current_liability' ? 'financing' : 'operating';

export const JOURNAL_SOURCES = [
  'manual',
  'opening_balance',
  'sale',
  'payment',
  'expense',
  'stock',
  'reversal',
  'bill',
  'supplier_payment',
  'bank',
  'depreciation',
  'asset_disposal',
  'payroll',
] as const;
export type JournalSource = (typeof JOURNAL_SOURCES)[number];
export const JOURNAL_SOURCE_LABELS: Record<JournalSource, string> = {
  manual: 'Manual journal',
  opening_balance: 'Opening balances',
  sale: 'Sale',
  payment: 'Payment',
  expense: 'Expense',
  stock: 'Stock',
  reversal: 'Reversal',
  bill: 'Supplier bill',
  supplier_payment: 'Supplier payment',
  bank: 'Bank statement',
  depreciation: 'Depreciation',
  asset_disposal: 'Asset disposal',
  payroll: 'Payroll',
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
    cashFlowClass: z.enum(CASH_FLOW_CLASSES).optional(),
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
  cashFlowClass: z.enum(CASH_FLOW_CLASSES).optional(),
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
  corporateTaxRate: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100, 'Enter a rate from 0 to 100.')
    .optional(),
  financialYearStartMonth: z.coerce.number().int().min(1).max(12).optional(),
});
export type LedgerSettingsInput = z.input<typeof ledgerSettingsInputSchema>;

/** Lock the books up to a date (or open them with null). Moving the date back needs a reason. */
export const ledgerLockSchema = z.object({
  lockedUntil: isoDate.nullable(),
  reason: optionalText(300),
});
export type LedgerLockInput = z.input<typeof ledgerLockSchema>;

export const JOURNAL_TEMPLATE_SIDES = ['debit', 'credit'] as const;
export type JournalTemplateSide = (typeof JOURNAL_TEMPLATE_SIDES)[number];

export const journalTemplateInputSchema = z.object({
  name: requiredText('Name', 120),
  memo: requiredText('Description', 300),
  lines: z
    .array(
      z.object({
        accountId: uuid,
        side: z.enum(JOURNAL_TEMPLATE_SIDES),
        description: optionalText(300),
      }),
    )
    .min(2, 'A template needs at least two lines.')
    .max(50, 'Use 50 lines or fewer.')
    .refine((lines) => lines.some((l) => l.side === 'debit') && lines.some((l) => l.side === 'credit'), {
      message: 'A template needs at least one debit and one credit line.',
    }),
});
export type JournalTemplateInput = z.input<typeof journalTemplateInputSchema>;

// ── Financial statements ──────────────────────────────────────────────────────

export const STATEMENT_KINDS = ['income_statement', 'financial_position', 'cash_flows'] as const;
export type StatementKind = (typeof STATEMENT_KINDS)[number];
export const STATEMENT_TITLES: Record<StatementKind, string> = {
  income_statement: 'Income Statement',
  financial_position: 'Statement of Financial Position',
  cash_flows: 'Statement of Cash Flows',
};

export const STATEMENT_COMPARISONS = ['none', 'previous', 'last_year'] as const;
export type StatementComparison = (typeof STATEMENT_COMPARISONS)[number];

export const incomeStatementQuerySchema = z
  .object({
    dateFrom: isoDate,
    dateTo: isoDate,
    branchId: uuid.optional(),
    compare: z.enum(STATEMENT_COMPARISONS).default('previous'),
    /** One column per month of the period instead of a single column. */
    monthly: booleanQuery,
    showEmpty: booleanQuery,
  })
  .refine((v) => v.dateFrom <= v.dateTo, { message: 'The start date must be on or before the end date.', path: ['dateFrom'] });
export type IncomeStatementQuery = z.input<typeof incomeStatementQuerySchema>;

export const financialPositionQuerySchema = z.object({
  asAt: isoDate,
  /** Compare with the end of the previous financial year. */
  compare: z.enum(['none', 'year_end']).default('year_end'),
  showEmpty: booleanQuery,
});
export type FinancialPositionQuery = z.input<typeof financialPositionQuerySchema>;

export const cashFlowQuerySchema = z
  .object({
    dateFrom: isoDate,
    dateTo: isoDate,
    compare: z.enum(STATEMENT_COMPARISONS).default('none'),
  })
  .refine((v) => v.dateFrom <= v.dateTo, { message: 'The start date must be on or before the end date.', path: ['dateFrom'] });
export type CashFlowQuery = z.input<typeof cashFlowQuerySchema>;

export const balanceBreakdownQuerySchema = z.object({
  account: z.enum(['receivables', 'payables']),
  asAt: isoDate,
});
export type BalanceBreakdownQuery = z.input<typeof balanceBreakdownQuerySchema>;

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
  cashFlowClass: CashFlowClass;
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
  systemKey: LedgerSystemKey | null;
}

/** Clients and suppliers a journal line can name (Receivables and Payables lines). */
export interface LedgerPartiesDto {
  clients: { id: string; name: string }[];
  suppliers: { id: string; name: string }[];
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
  /** Nothing can be posted on or before this date; null when the books are open. */
  lockedUntil: string | null;
  corporateTaxRate: string;
  financialYearStartMonth: number;
}

export interface JournalTemplateLineDto {
  accountId: string;
  accountCode: string;
  accountName: string;
  side: JournalTemplateSide;
  description: string | null;
}

export interface JournalTemplateDto {
  id: string;
  key: string | null;
  name: string;
  memo: string;
  lines: JournalTemplateLineDto[];
}

export interface StatementColumnDto {
  key: string;
  label: string;
  /** The dates behind the column, for opening the General Ledger from an amount. */
  dateFrom: string | null;
  dateTo: string | null;
  /** A difference column, not a period of its own. */
  isChange?: boolean;
}

/**
 * heading: a section title, no amounts. line: an account or a cash flow line.
 * detail: an account inside a grouped line. subtotal / total: sums. ratio: a percentage.
 * estimate: a figure that is not in the books (the corporate tax estimate).
 */
export type StatementRowKind = 'heading' | 'line' | 'detail' | 'subtotal' | 'total' | 'ratio' | 'estimate';

export interface StatementRowDto {
  key: string;
  label: string;
  kind: StatementRowKind;
  /** One per column; null where nothing applies. Ratios are percentages. */
  values: (string | null)[];
  /** The account an amount opens in the General Ledger. */
  accountId: string | null;
  /** Receivables and Payables open a per-client or per-supplier list. */
  breakdown: 'receivables' | 'payables' | null;
  /** Something the Account Officer should act on (Opening balance equity not zero). */
  warning: boolean;
}

export interface StatementCheckDto {
  label: string;
  ok: boolean;
  detail: string;
}

export interface StatementDto {
  kind: StatementKind;
  title: string;
  /** The period or date, in words. */
  period: string;
  branchName: string | null;
  columns: StatementColumnDto[];
  rows: StatementRowDto[];
  checks: StatementCheckDto[];
  notes: string[];
  /** Corporate tax not yet posted for the period, estimated at the tax rate. */
  taxEstimate: { amount: string; dateTo: string; rate: string } | null;
  /** Cash flows only: profit to operating cash, collapsed under the statement. */
  reconciliation: StatementRowDto[] | null;
  generatedAt: string;
}

export interface BalanceBreakdownDto {
  account: 'receivables' | 'payables';
  asAt: string;
  rows: { id: string | null; name: string; amount: string }[];
  total: string;
}

export interface LedgerDashboardDto {
  financialYear: { dateFrom: string; dateTo: string };
  yearToDate: {
    netRevenue: string;
    grossProfit: string;
    /** Percent, or null with no revenue. */
    grossMargin: string | null;
    operatingExpenses: string;
    netProfit: string;
  };
  cash: { accountId: string; code: string; name: string; balance: string; lastReconciled: string | null }[];
  receivables: string;
  payables: string;
  inputTax: string;
  taxPayable: string;
  months: { month: string; revenue: string; expenses: string; profit: string }[];
  /** Total cash and bank at each month end of the chart (the current month: today). */
  cashTrend: { month: string; balance: string }[];
  /** The six largest expense accounts this financial year. */
  topExpenses: { accountId: string; name: string; amount: string }[];
  /** Every other expense account this financial year, together. */
  otherExpenses: string;
  /** What clients owe and what is owed to suppliers today, by days past due. */
  ageing: {
    receivables: { buckets: Record<AgeingBucket, string>; other: string; total: string };
    payables: { buckets: Record<AgeingBucket, string>; other: string; total: string };
  };
  attention: {
    held: number;
    unallocated: number;
    inTransit: string;
    openingBalanceEquity: string;
    drafts: number;
    lockedUntil: string | null;
    /** Month ends since the lock date (or the books start) that are not locked yet. */
    unlockedMonths: number;
    draftBills: number;
    billsOverdue: number;
    billsDueThisWeek: number;
    /** Clients with money owing more than 60 days past due. */
    clientsOver60: number;
    /** Posted lines on asset accounts not yet in the fixed asset register. */
    unregisteredAssets: number;
    /** The month depreciation is due for next, when a finished month hasn't been run. */
    depreciationDue: string | null;
    /** Monthly expense categories (electricity, water…) with nothing recorded last month. */
    missingMonthly: { month: string; categories: string[] } | null;
    /** A finished month with employees on the payroll and no run yet. */
    payrollNotRun: string | null;
    /** PAYE, SSNIT and salaries still owed by approved runs, overdue or due within a week. */
    payrollOwed: { runId: string; month: string; label: string; outstanding: string; dueDate: string; overdue: boolean }[];
    /** Employees on the payroll missing a Ghana Card, SSNIT number or bank details. */
    employeesMissingDetails: number;
    /** Months with both a payroll run and a salaries journal typed by hand. */
    salariesTwice: string[];
  };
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
