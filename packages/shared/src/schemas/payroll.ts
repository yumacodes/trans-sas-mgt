import { z } from 'zod';
import type Decimal from 'decimal.js';
import { toDecimal } from '../money';
import { isoDate, moneyString, optionalEmail, optionalPhone, optionalText, requiredText, uuid } from './common';
import { monthString } from './books';

/**
 * Payroll: employees, the rates PAYE and SSNIT are worked out with, and the monthly run.
 * The calculation lives here so the server and the screens agree to the pesewa.
 */

export const PAY_METHODS = ['bank', 'mobile_money', 'cash'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];
export const PAY_METHOD_LABELS: Record<PayMethod, string> = { bank: 'Bank transfer', mobile_money: 'Mobile money', cash: 'Cash' };

/** One-off items entered on a run. Loan repayments are added by the run itself. */
export const PAYROLL_ITEM_KINDS = ['earning', 'overtime', 'bonus', 'deduction', 'loan'] as const;
export type PayrollItemKind = (typeof PAYROLL_ITEM_KINDS)[number];
export const PAYROLL_ITEM_KIND_LABELS: Record<PayrollItemKind, string> = {
  earning: 'Other earning or arrears',
  overtime: 'Overtime',
  bonus: 'Bonus',
  deduction: 'Deduction',
  loan: 'Loan or advance repayment',
};

export const PAYROLL_RUN_STATUSES = ['draft', 'approved', 'paid'] as const;
export type PayrollRunStatus = (typeof PAYROLL_RUN_STATUSES)[number];
export const PAYROLL_RUN_STATUS_LABELS: Record<PayrollRunStatus, string> = { draft: 'Draft', approved: 'Approved', paid: 'Paid' };

/** What a run owes once approved, each paid separately. */
export const PAYROLL_PAYMENT_KINDS = ['net', 'paye', 'tier1', 'tier2', 'deductions'] as const;
export type PayrollPaymentKind = (typeof PAYROLL_PAYMENT_KINDS)[number];
export const PAYROLL_PAYMENT_KIND_LABELS: Record<PayrollPaymentKind, string> = {
  net: 'Net salaries to staff',
  paye: 'PAYE to GRA',
  tier1: 'SSNIT Tier 1',
  tier2: 'Tier 2 pension to trustees',
  deductions: 'Other deductions',
};

export const LOAN_KINDS = ['loan', 'advance'] as const;
export type LoanKind = (typeof LOAN_KINDS)[number];
export const LOAN_KIND_LABELS: Record<LoanKind, string> = { loan: 'Staff loan', advance: 'Salary advance' };

// ── Rates ────────────────────────────────────────────────────────────────────

const percent = (label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && toDecimal(v).lte(100), `${label}: enter a percentage from 0 to 100.`);

export const payeBandSchema = z.object({
  /** Width of the band in cedis a month; empty for the top band. */
  width: z
    .union([z.string(), z.number(), z.null()])
    .transform((v) => (v === null || String(v).trim() === '' ? null : String(v).trim()))
    .refine((v) => v === null || (/^\d{1,9}(\.\d{1,2})?$/.test(v) && toDecimal(v).gt(0)), 'Enter the band’s width in cedis.'),
  rate: percent('Rate'),
});

export const payrollRatesSchema = z
  .object({
    payeBands: z.array(payeBandSchema).min(1, 'Add at least one PAYE band.').max(12),
    ssnitEmployeeRate: percent('Employee SSNIT'),
    ssnitEmployerRate: percent('Employer SSNIT'),
    tier2Rate: percent('Tier 2'),
    ssnitFloor: moneyString('SSNIT minimum'),
    ssnitCeiling: moneyString('SSNIT maximum', { allowZero: false }),
    /** SSNIT on basic salary only (usual), or on basic plus allowances. */
    ssnitOnAllowances: z.boolean().default(false),
    bonusCapPercent: percent('Bonus limit'),
    bonusRate: percent('Bonus rate'),
    overtimeThresholdPercent: percent('Overtime limit'),
    overtimeLowRate: percent('Overtime rate'),
    overtimeHighRate: percent('Overtime rate above the limit'),
    nonResidentRate: percent('Non-resident rate'),
  })
  .superRefine((v, ctx) => {
    v.payeBands.forEach((b, i) => {
      const last = i === v.payeBands.length - 1;
      if (last && b.width !== null) ctx.addIssue({ code: 'custom', path: ['payeBands', i, 'width'], message: 'Leave the top band’s width empty: it covers everything above.' });
      if (!last && b.width === null) ctx.addIssue({ code: 'custom', path: ['payeBands', i, 'width'], message: 'Only the top band can be open-ended.' });
    });
    if (toDecimal(v.tier2Rate).gt(toDecimal(v.ssnitEmployeeRate).plus(toDecimal(v.ssnitEmployerRate)))) {
      ctx.addIssue({ code: 'custom', path: ['tier2Rate'], message: 'Tier 2 is part of the total SSNIT, so it can’t be more than both rates together.' });
    }
    if (toDecimal(v.ssnitCeiling).lte(toDecimal(v.ssnitFloor))) {
      ctx.addIssue({ code: 'custom', path: ['ssnitCeiling'], message: 'The maximum must be above the minimum.' });
    }
  });
export type PayrollRates = z.infer<typeof payrollRatesSchema>;
export type PayrollRatesInputShape = z.input<typeof payrollRatesSchema>;

export const payrollRatesInputSchema = z.object({
  effectiveFrom: isoDate.refine((v) => v.endsWith('-01'), 'Rates apply from the first day of a month.'),
  note: optionalText(500),
  rates: payrollRatesSchema,
});
export type PayrollRatesInput = z.input<typeof payrollRatesInputSchema>;

export interface PayrollRatesDto {
  id: string;
  effectiveFrom: string;
  note: string | null;
  rates: PayrollRates;
  /** Runs worked out with these rates; such rates can't be changed. */
  runs: number;
}

// ── Employees ────────────────────────────────────────────────────────────────

export const employeeAllowanceSchema = z.object({
  id: uuid.optional(),
  name: requiredText('Allowance', 80),
  amount: moneyString('Amount', { allowZero: false }),
  taxable: z.boolean().default(true),
  isActive: z.boolean().default(true),
});
export type EmployeeAllowanceInput = z.input<typeof employeeAllowanceSchema>;

export const employeeInputSchema = z
  .object({
    fullName: requiredText('Full name', 160),
    branchId: uuid.nullable().optional(),
    jobTitle: optionalText(120),
    email: optionalEmail,
    phone: optionalPhone,
    startDate: isoDate,
    endDate: isoDate.nullable().optional(),
    ghanaCard: optionalText(30),
    ssnitNumber: optionalText(30),
    tier2Trustee: optionalText(120),
    payMethod: z.enum(PAY_METHODS),
    bankName: optionalText(120),
    bankBranch: optionalText(120),
    accountName: optionalText(160),
    accountNumber: optionalText(40),
    basicSalary: moneyString('Basic salary'),
    resident: z.boolean().default(true),
    ssnitExempt: z.boolean().default(false),
    juniorStaff: z.boolean().default(false),
    userId: uuid.nullable().optional(),
    notes: optionalText(1000),
    allowances: z.array(employeeAllowanceSchema).max(20).default([]),
  })
  .superRefine((v, ctx) => {
    if (v.endDate && v.endDate < v.startDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'The last day can’t be before the start date.' });
    if (v.payMethod === 'bank') {
      if (!v.bankName) ctx.addIssue({ code: 'custom', path: ['bankName'], message: 'Enter the bank, or choose another way of paying.' });
      if (!v.accountNumber) ctx.addIssue({ code: 'custom', path: ['accountNumber'], message: 'Enter the account number.' });
    }
    if (v.payMethod === 'mobile_money' && !v.accountNumber) ctx.addIssue({ code: 'custom', path: ['accountNumber'], message: 'Enter the mobile money number.' });
  });
export type EmployeeInput = z.input<typeof employeeInputSchema>;
export type EmployeeOutput = z.output<typeof employeeInputSchema>;

export interface EmployeeAllowanceDto {
  id: string;
  name: string;
  amount: string;
  taxable: boolean;
  isActive: boolean;
}

export interface EmployeeLoanDto {
  id: string;
  employeeId: string;
  employeeNumber: string;
  employeeName: string;
  kind: LoanKind;
  date: string;
  amount: string;
  monthlyRepayment: string;
  firstMonth: string;
  paidFromLabel: string;
  repaid: string;
  balance: string;
  status: 'active' | 'cleared' | 'cancelled';
  entryId: string | null;
  note: string | null;
  canCancel: boolean;
}

export interface EmployeeListItemDto {
  id: string;
  number: string;
  fullName: string;
  branchName: string | null;
  jobTitle: string | null;
  payMethod: PayMethod;
  basicSalary: string;
  allowancesTotal: string;
  active: boolean;
  startDate: string;
  endDate: string | null;
  /** Details the returns need and the record lacks. */
  missing: string[];
  loanBalance: string;
}

export interface EmployeePayHistoryDto {
  runId: string;
  month: string;
  status: PayrollRunStatus;
  gross: string;
  employeeSsnit: string;
  paye: string;
  deductions: string;
  net: string;
}

export interface EmployeeDto extends EmployeeListItemDto {
  branchId: string | null;
  email: string | null;
  phone: string | null;
  ghanaCard: string | null;
  ssnitNumber: string | null;
  tier2Trustee: string | null;
  bankName: string | null;
  bankBranch: string | null;
  accountName: string | null;
  accountNumber: string | null;
  resident: boolean;
  ssnitExempt: boolean;
  juniorStaff: boolean;
  userId: string | null;
  userName: string | null;
  notes: string | null;
  allowances: EmployeeAllowanceDto[];
  loans: EmployeeLoanDto[];
  history: EmployeePayHistoryDto[];
}

/** Account numbers on lists: the last four digits only. */
export function maskAccount(value: string | null | undefined) {
  if (!value) return null;
  const v = value.replace(/\s/g, '');
  return v.length <= 4 ? v : `••••${v.slice(-4)}`;
}

/** What GRA, SSNIT and the bank need that the record doesn't have. */
export function employeeMissing(e: {
  ghanaCard: string | null;
  ssnitNumber: string | null;
  ssnitExempt: boolean;
  payMethod: string;
  bankName: string | null;
  accountNumber: string | null;
}): string[] {
  const out: string[] = [];
  if (!e.ghanaCard) out.push('Ghana Card number');
  if (!e.ssnitExempt && !e.ssnitNumber) out.push('SSNIT number');
  if (e.payMethod === 'bank' && (!e.bankName || !e.accountNumber)) out.push('Bank details');
  if (e.payMethod === 'mobile_money' && !e.accountNumber) out.push('Mobile money number');
  return out;
}

export const employeeLoanInputSchema = z
  .object({
    employeeId: uuid,
    kind: z.enum(LOAN_KINDS),
    date: isoDate,
    amount: moneyString('Amount', { allowZero: false }),
    monthlyRepayment: moneyString('Monthly repayment', { allowZero: false }),
    firstMonth: monthString,
    paidFromAccountId: uuid,
    note: optionalText(300),
  })
  .superRefine((v, ctx) => {
    if (toDecimal(v.monthlyRepayment).gt(toDecimal(v.amount))) {
      ctx.addIssue({ code: 'custom', path: ['monthlyRepayment'], message: 'The monthly repayment can’t be more than the amount.' });
    }
    if (v.firstMonth < v.date.slice(0, 7)) ctx.addIssue({ code: 'custom', path: ['firstMonth'], message: 'Repayments can’t start before the money is paid.' });
  });
export type EmployeeLoanInput = z.input<typeof employeeLoanInputSchema>;

// ── Runs ─────────────────────────────────────────────────────────────────────

const workingDays = z.coerce.number().int().min(1, 'Between 1 and 31.').max(31, 'Between 1 and 31.');

export const payrollRunCreateSchema = z.object({ month: monthString, payDate: isoDate, workingDays: workingDays.default(22) });
export type PayrollRunCreateInput = z.input<typeof payrollRunCreateSchema>;
export const payrollRunUpdateSchema = z.object({ payDate: isoDate, workingDays });

export const payrollItemSchema = z
  .object({
    kind: z.enum(PAYROLL_ITEM_KINDS),
    description: requiredText('Description', 120),
    amount: moneyString('Amount'),
    taxable: z.boolean().default(true),
    loanId: uuid.nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if ((v.kind === 'loan') !== Boolean(v.loanId)) ctx.addIssue({ code: 'custom', path: ['kind'], message: 'Loan repayments are added by the run itself.' });
  });
export type PayrollItemInput = z.input<typeof payrollItemSchema>;

export const payrollLineUpdateSchema = z.object({
  unpaidDays: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim() || '0')
    .refine((v) => /^\d{1,2}(\.\d{1,2})?$/.test(v), 'Enter the number of days.'),
  items: z.array(payrollItemSchema).max(30),
});
export type PayrollLineUpdateInput = z.input<typeof payrollLineUpdateSchema>;

export const payrollPaymentSchema = z.object({
  kind: z.enum(PAYROLL_PAYMENT_KINDS),
  date: isoDate,
  amount: moneyString('Amount', { allowZero: false }),
  accountId: uuid,
  reference: optionalText(120),
});
export type PayrollPaymentInput = z.input<typeof payrollPaymentSchema>;

export const payslipEmailSchema = z.object({ message: optionalText(2000) });

/** Everything worked out for one employee for one month. Amounts in cedis, two places. */
export interface PayCalc {
  basicSalary: string;
  unpaidDeduction: string;
  basicEarned: string;
  taxableAllowances: string;
  nonTaxableAllowances: string;
  otherEarnings: string;
  nonTaxableEarnings: string;
  overtime: string;
  bonus: string;
  gross: string;
  ssnitBase: string;
  employeeSsnit: string;
  employerSsnit: string;
  tier1: string;
  tier2: string;
  /** Bonus taxed at the flat rate, and the excess added to chargeable income. */
  bonusFlat: string;
  bonusFlatTax: string;
  bonusExcess: string;
  overtimeTax: string;
  chargeable: string;
  bands: { from: string; to: string | null; rate: string; taxed: string; tax: string }[];
  bandTax: string;
  paye: string;
  loanRepayments: string;
  deductions: string;
  totalDeductions: string;
  net: string;
  resident: boolean;
}

export interface PayInput {
  basicSalary: string;
  unpaidDays: string;
  workingDays: number;
  allowances: { name: string; amount: string; taxable: boolean }[];
  items: { kind: PayrollItemKind; amount: string; taxable: boolean }[];
  resident: boolean;
  ssnitExempt: boolean;
  juniorStaff: boolean;
  /** Bonus already taxed at the flat rate earlier in the calendar year. */
  bonusFlatThisYear: string;
}

const round = (d: Decimal) => d.toDecimalPlaces(2);
const pct = (amount: Decimal, rate: string) => round(amount.mul(toDecimal(rate)).div(100));
const s = (d: Decimal) => round(d).toFixed(2);
const sumOf = (rows: { amount: string }[]) => rows.reduce((t, r) => t.plus(toDecimal(r.amount)), toDecimal(0));
const max0 = (d: Decimal) => (d.isNegative() ? toDecimal(0) : d);

/**
 * Work out one employee's pay for the month.
 *
 * SSNIT is on basic salary (plus allowances if the rates say so), raised to the minimum and
 * capped at the maximum. Employee and employer shares are each rounded; Tier 2 is rounded and
 * Tier 1 takes the rest, so the two tiers always add up to what is deducted and contributed.
 *
 * PAYE for a resident: bonus up to the yearly limit at the flat rate; junior staff overtime at
 * its own two rates; everything else taxable, less employee SSNIT, through the monthly bands.
 * A non-resident pays the flat rate on all taxable pay.
 */
export function calculatePay(input: PayInput, rates: PayrollRates): PayCalc {
  const basic = toDecimal(input.basicSalary);
  const unpaidDays = toDecimal(input.unpaidDays);
  const unpaidDeduction = Decimal_min(round(basic.mul(unpaidDays).div(Math.max(1, input.workingDays))), basic);
  const basicEarned = basic.minus(unpaidDeduction);

  const taxableAllowances = sumOf(input.allowances.filter((a) => a.taxable));
  const nonTaxableAllowances = sumOf(input.allowances.filter((a) => !a.taxable));
  const otherEarnings = sumOf(input.items.filter((i) => i.kind === 'earning' && i.taxable));
  const nonTaxableEarnings = sumOf(input.items.filter((i) => i.kind === 'earning' && !i.taxable));
  const overtime = sumOf(input.items.filter((i) => i.kind === 'overtime'));
  const bonus = sumOf(input.items.filter((i) => i.kind === 'bonus'));
  const loanRepayments = sumOf(input.items.filter((i) => i.kind === 'loan'));
  const deductions = sumOf(input.items.filter((i) => i.kind === 'deduction'));
  const gross = basicEarned.plus(taxableAllowances).plus(nonTaxableAllowances).plus(otherEarnings).plus(nonTaxableEarnings).plus(overtime).plus(bonus);

  // SSNIT
  let ssnitBase = toDecimal(0);
  let employeeSsnit = toDecimal(0);
  let employerSsnit = toDecimal(0);
  let tier2 = toDecimal(0);
  if (!input.ssnitExempt) {
    const raw = basicEarned.plus(rates.ssnitOnAllowances ? taxableAllowances.plus(nonTaxableAllowances) : 0);
    if (raw.gt(0)) {
      ssnitBase = Decimal_min(Decimal_max(raw, toDecimal(rates.ssnitFloor)), toDecimal(rates.ssnitCeiling));
      employeeSsnit = pct(ssnitBase, rates.ssnitEmployeeRate);
      employerSsnit = pct(ssnitBase, rates.ssnitEmployerRate);
      tier2 = Decimal_min(pct(ssnitBase, rates.tier2Rate), employeeSsnit.plus(employerSsnit));
    }
  }
  const tier1 = employeeSsnit.plus(employerSsnit).minus(tier2);

  // PAYE
  let bonusFlat = toDecimal(0);
  let bonusFlatTax = toDecimal(0);
  let bonusExcess = toDecimal(0);
  let overtimeTax = toDecimal(0);
  let chargeable: Decimal;
  const bands: PayCalc['bands'] = [];
  let bandTax = toDecimal(0);
  if (!input.resident) {
    chargeable = basicEarned.plus(taxableAllowances).plus(otherEarnings).plus(overtime).plus(bonus);
    bandTax = pct(chargeable, rates.nonResidentRate);
    bands.push({ from: '0.00', to: null, rate: rates.nonResidentRate, taxed: s(chargeable), tax: s(bandTax) });
  } else {
    const cap = pct(basic.mul(12), rates.bonusCapPercent);
    const left = max0(cap.minus(toDecimal(input.bonusFlatThisYear)));
    bonusFlat = Decimal_min(bonus, left);
    bonusFlatTax = pct(bonusFlat, rates.bonusRate);
    bonusExcess = bonus.minus(bonusFlat);

    let overtimeCharged = overtime;
    if (input.juniorStaff && overtime.gt(0)) {
      const limit = pct(basic, rates.overtimeThresholdPercent);
      const low = Decimal_min(overtime, limit);
      overtimeTax = pct(low, rates.overtimeLowRate).plus(pct(overtime.minus(low), rates.overtimeHighRate));
      overtimeCharged = toDecimal(0);
    }
    chargeable = max0(basicEarned.plus(taxableAllowances).plus(otherEarnings).plus(overtimeCharged).plus(bonusExcess).minus(employeeSsnit));

    let from = toDecimal(0);
    let exact = toDecimal(0);
    for (const b of rates.payeBands) {
      const to = b.width === null ? null : from.plus(toDecimal(b.width));
      const taxed = max0((to === null ? chargeable : Decimal_min(chargeable, to)).minus(from));
      const tax = taxed.mul(toDecimal(b.rate)).div(100);
      exact = exact.plus(tax);
      bands.push({ from: s(from), to: to === null ? null : s(to), rate: b.rate, taxed: s(taxed), tax: s(tax) });
      if (to === null) break;
      from = to;
    }
    bandTax = round(exact);
  }
  const paye = bandTax.plus(bonusFlatTax).plus(overtimeTax);
  const totalDeductions = employeeSsnit.plus(paye).plus(loanRepayments).plus(deductions);
  const net = gross.minus(totalDeductions);

  return {
    basicSalary: s(basic),
    unpaidDeduction: s(unpaidDeduction),
    basicEarned: s(basicEarned),
    taxableAllowances: s(taxableAllowances),
    nonTaxableAllowances: s(nonTaxableAllowances),
    otherEarnings: s(otherEarnings),
    nonTaxableEarnings: s(nonTaxableEarnings),
    overtime: s(overtime),
    bonus: s(bonus),
    gross: s(gross),
    ssnitBase: s(ssnitBase),
    employeeSsnit: s(employeeSsnit),
    employerSsnit: s(employerSsnit),
    tier1: s(tier1),
    tier2: s(tier2),
    bonusFlat: s(bonusFlat),
    bonusFlatTax: s(bonusFlatTax),
    bonusExcess: s(bonusExcess),
    overtimeTax: s(overtimeTax),
    chargeable: s(chargeable),
    bands,
    bandTax: s(bandTax),
    paye: s(paye),
    loanRepayments: s(loanRepayments),
    deductions: s(deductions),
    totalDeductions: s(totalDeductions),
    net: s(net),
    resident: input.resident,
  };
}

function Decimal_min(a: Decimal, b: Decimal) {
  return a.lt(b) ? a : b;
}
function Decimal_max(a: Decimal, b: Decimal) {
  return a.gt(b) ? a : b;
}

/** Due dates of what a run owes: PAYE by the 15th and SSNIT by the 14th of the next month. */
export function payrollDueDate(kind: PayrollPaymentKind, month: string, payDate: string) {
  if (kind === 'net' || kind === 'deductions') return payDate;
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return `${next}-${kind === 'paye' ? '15' : '14'}`;
}

export interface PayrollLineDto {
  id: string;
  employeeId: string;
  employeeNumber: string;
  fullName: string;
  jobTitle: string | null;
  branchId: string | null;
  branchName: string | null;
  email: string | null;
  ghanaCard: string | null;
  ssnitNumber: string | null;
  tier2Trustee: string | null;
  payMethod: PayMethod;
  bankName: string | null;
  bankBranch: string | null;
  accountName: string | null;
  accountNumber: string | null;
  resident: boolean;
  basicSalary: string;
  unpaidDays: string;
  allowances: { name: string; amount: string; taxable: boolean }[];
  items: { id: string; kind: PayrollItemKind; description: string; amount: string; taxable: boolean; loanId: string | null }[];
  calc: PayCalc;
  /** Last month's gross, for the 20% check. */
  previousGross: string | null;
  flags: string[];
  /** Flags that stop the run being approved. */
  blocking: boolean;
  emailedAt: string | null;
}

export interface PayrollTotalsDto {
  employees: number;
  basicEarned: string;
  allowances: string;
  overtime: string;
  bonus: string;
  otherEarnings: string;
  gross: string;
  employeeSsnit: string;
  employerSsnit: string;
  tier1: string;
  tier2: string;
  paye: string;
  loanRepayments: string;
  deductions: string;
  net: string;
  /** Gross pay plus employer SSNIT. */
  employerCost: string;
}

export interface PayrollOwedDto {
  kind: PayrollPaymentKind;
  label: string;
  total: string;
  paid: string;
  outstanding: string;
  dueDate: string;
}

export interface PayrollPaymentDto {
  id: string;
  kind: PayrollPaymentKind;
  date: string;
  amount: string;
  accountLabel: string;
  reference: string | null;
  entryId: string | null;
  entryNumber: string | null;
}

export interface PayrollRunListItemDto {
  id: string;
  number: string;
  month: string;
  status: PayrollRunStatus;
  payDate: string;
  employees: number;
  gross: string;
  paye: string;
  net: string;
  outstanding: string;
  entryId: string | null;
  entryNumber: string | null;
}

export interface PayrollRunDto extends PayrollRunListItemDto {
  workingDays: number;
  rates: PayrollRatesDto;
  lines: PayrollLineDto[];
  totals: PayrollTotalsDto;
  byBranch: (PayrollTotalsDto & { branchName: string })[];
  owed: PayrollOwedDto[];
  payments: PayrollPaymentDto[];
  approvedAt: string | null;
  approvedByName: string | null;
  canEdit: boolean;
  canReopen: boolean;
  canDelete: boolean;
  /** Employees who started, left or changed pay since the run was built. */
  outOfDate: boolean;
}

export interface PayrollNextRunDto {
  month: string;
  /** Set when a run can't be started now, saying why. */
  blockedBy: string | null;
  ratesFrom: string | null;
  activeEmployees: number;
}

export interface PayeAnnualRowDto {
  employeeId: string;
  number: string;
  fullName: string;
  ghanaCard: string | null;
  months: { month: string; gross: string; employeeSsnit: string; chargeable: string; paye: string }[];
  gross: string;
  employeeSsnit: string;
  chargeable: string;
  paye: string;
}

export interface PayeAnnualDto {
  year: number;
  rows: PayeAnnualRowDto[];
  gross: string;
  employeeSsnit: string;
  chargeable: string;
  paye: string;
  /** PAYE credited to the PAYE payable account by payroll runs in the year, to check against. */
  postedPaye: string;
}
