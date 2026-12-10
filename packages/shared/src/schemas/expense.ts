import { z } from 'zod';
import { isoDate, listQuerySchema, moneyString, optionalText, requiredText, uuid } from './common';
import { PROFORMA_CURRENCIES, type ProformaCurrency } from './proforma';

/**
 * Expense transactions. General expenses, Tender-In and Tender-Out share one table but are
 * separate classifications: Tender-In is money received in connection with a tender and is
 * kept apart from customer receipts; Tender-Out is money paid out for a tender (fees, bonds).
 * How each is treated in the accounts is still to be confirmed by the company.
 */
export const EXPENSE_KINDS = ['general', 'tender_in', 'tender_out'] as const;
export type ExpenseKind = (typeof EXPENSE_KINDS)[number];

export const EXPENSE_KIND_LABELS: Record<ExpenseKind, string> = {
  general: 'General expense',
  tender_in: 'Tender-In',
  tender_out: 'Tender-Out',
};

/** URL segment used for each kind, e.g. /expenses/tender-in. */
export const EXPENSE_KIND_SLUGS: Record<ExpenseKind, string> = {
  general: 'general',
  tender_in: 'tender-in',
  tender_out: 'tender-out',
};

/**
 * pending  → recorded, awaiting approval (editable)
 * approved → confirmed; counted in reports
 * rejected → declined by an approver
 * voided   → cancelled after approval; kept for the audit trail, never counted
 */
export const EXPENSE_STATUSES = ['pending', 'approved', 'rejected', 'voided'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const EXPENSE_STATUS_LABELS: Record<ExpenseStatus, string> = {
  pending: 'Pending approval',
  approved: 'Approved',
  rejected: 'Rejected',
  voided: 'Voided',
};

/** Allowed status changes. Approve/reject need `expenses.approve`; voiding needs it too. */
export const EXPENSE_TRANSITIONS: Record<ExpenseStatus, ExpenseStatus[]> = {
  pending: ['approved', 'rejected'],
  approved: ['voided'],
  rejected: [],
  voided: [],
};

export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'cheque', 'mobile_money', 'card', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
  mobile_money: 'Mobile money',
  card: 'Card',
  other: 'Other',
};

export const expenseInputSchema = z.object({
  kind: z.enum(EXPENSE_KINDS),
  transactionDate: isoDate,
  currency: z.enum(PROFORMA_CURRENCIES),
  amount: moneyString('Amount', { allowZero: false }),
  category: requiredText('Category', 100),
  /** Who was paid, or who paid us. */
  counterparty: optionalText(200),
  /** Tender or opportunity reference this transaction belongs to (tender kinds). */
  tenderReference: optionalText(100),
  paymentMethod: z.enum(PAYMENT_METHODS),
  paymentReference: optionalText(100),
  description: optionalText(2000),
  branchId: uuid.nullable().optional(),
  /** The fixed category; its name is stored in `category`. */
  categoryId: uuid.nullable().optional(),
  /** The category's extra fields, by key. */
  details: z.record(z.string(), z.string().trim().max(200)).optional(),
  /** The period a prepaid category (rent, insurance) covers. */
  periodFrom: isoDate.nullable().optional(),
  periodTo: isoDate.nullable().optional(),
});
export type ExpenseInput = z.input<typeof expenseInputSchema>;

/** Editing keeps the kind fixed. */
export const expenseUpdateSchema = expenseInputSchema.omit({ kind: true });
export type ExpenseUpdateInput = z.input<typeof expenseUpdateSchema>;

export const expenseStatusSchema = z.object({
  status: z.enum(EXPENSE_STATUSES),
  reason: optionalText(500),
});

export const expenseListQuerySchema = listQuerySchema.extend({
  kind: z.enum(EXPENSE_KINDS),
  status: z.enum(EXPENSE_STATUSES).optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
});

export interface ExpenseDto {
  id: string;
  number: string;
  kind: ExpenseKind;
  transactionDate: string;
  currency: ProformaCurrency;
  amount: string;
  category: string;
  counterparty: string | null;
  tenderReference: string | null;
  paymentMethod: PaymentMethod;
  paymentReference: string | null;
  description: string | null;
  status: ExpenseStatus;
  statusReason: string | null;
  categoryId: string | null;
  details: Record<string, string>;
  periodFrom: string | null;
  periodTo: string | null;
  branch: { id: string; code: string; name: string } | null;
  recordedBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── Categories ──────────────────────────────────────────────────────────────

export const EXPENSE_FIELD_TYPES = ['text', 'number', 'date', 'month'] as const;
export type ExpenseFieldType = (typeof EXPENSE_FIELD_TYPES)[number];
export const EXPENSE_FIELD_TYPE_LABELS: Record<ExpenseFieldType, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  month: 'Month',
};

/** An extra detail a category asks for, such as the vehicle for fuel. */
export interface ExpenseCategoryField {
  key: string;
  label: string;
  type: ExpenseFieldType;
  required: boolean;
}

export const expenseCategoryFieldSchema = z.object({
  key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Use lower-case letters, numbers and _.'),
  label: requiredText('Label', 60),
  type: z.enum(EXPENSE_FIELD_TYPES),
  required: z.boolean(),
});

export const expenseCategoryInputSchema = z.object({
  name: requiredText('Name', 100),
  kinds: z.array(z.enum(EXPENSE_KINDS)).min(1, 'Choose at least one record type.'),
  accountId: uuid,
  fields: z
    .array(expenseCategoryFieldSchema)
    .max(8, 'At most 8 extra fields.')
    .refine((f) => new Set(f.map((x) => x.key)).size === f.length, 'Two fields have the same key.'),
  monthly: z.boolean(),
  prepaid: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.coerce.number().int().min(0).max(9999),
});
export type ExpenseCategoryInput = z.input<typeof expenseCategoryInputSchema>;

export interface ExpenseCategoryDto {
  id: string;
  name: string;
  kinds: ExpenseKind[];
  account: { id: string; code: string; name: string };
  fields: ExpenseCategoryField[];
  monthly: boolean;
  prepaid: boolean;
  isActive: boolean;
  sortOrder: number;
  /** Records using it; a used category can be hidden but not deleted. */
  used: number;
}

/** A key for a field from its label: "Bill month" becomes bill_month. */
export const fieldKeyFor = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^([0-9])/, 'f_$1')
    .slice(0, 40) || 'field';

const FIELD_FORMATS: Record<ExpenseFieldType, { re: RegExp; message: string }> = {
  text: { re: /^[\s\S]*$/, message: '' },
  number: { re: /^-?\d+(\.\d+)?$/, message: 'Enter a number.' },
  date: { re: /^\d{4}-\d{2}-\d{2}$/, message: 'Enter a date.' },
  month: { re: /^\d{4}-(0[1-9]|1[0-2])$/, message: 'Enter a month.' },
};

/**
 * Check a record's details against its category. Returns the details to store (only the
 * category's keys, trimmed, empty ones left out) and an error per field key.
 */
export function checkExpenseDetails(fields: ExpenseCategoryField[], details: Record<string, string> | undefined) {
  const clean: Record<string, string> = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const value = (details?.[f.key] ?? '').trim();
    if (!value) {
      if (f.required) errors[f.key] = `Enter the ${f.label.toLowerCase()}.`;
      continue;
    }
    const format = FIELD_FORMATS[f.type];
    if (!format.re.test(value)) errors[f.key] = format.message;
    else clean[f.key] = value;
  }
  return { clean, errors };
}

/** Months from one ISO date to another, both included: 2026-01-15 to 2026-03-01 is 3. */
export function monthsCovered(from: string, to: string) {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty! - fy!) * 12 + (tm! - fm!) + 1;
}
