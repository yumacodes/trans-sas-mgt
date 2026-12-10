import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { Prisma } from '@prisma/client';
import {
  LEDGER_BASE_CURRENCY,
  LOAN_KIND_LABELS,
  PAYROLL_ITEM_KIND_LABELS,
  PAYROLL_PAYMENT_KIND_LABELS,
  PAYROLL_PAYMENT_KINDS,
  PAY_METHOD_LABELS,
  calculatePay,
  employeeInputSchema,
  employeeLoanInputSchema,
  employeeMissing,
  maskAccount,
  payrollDueDate,
  payrollLineUpdateSchema,
  payrollPaymentSchema,
  payrollRatesInputSchema,
  payrollRatesSchema,
  payrollRunCreateSchema,
  payrollRunUpdateSchema,
  payslipEmailSchema,
  uuid,
  type EmployeeDto,
  type EmployeeListItemDto,
  type EmployeeLoanDto,
  type LedgerSystemKey,
  type LoanKind,
  type PayCalc,
  type PayInput,
  type PayMethod,
  type PayeAnnualDto,
  type PayrollItemKind,
  type PayrollLineDto,
  type PayrollNextRunDto,
  type PayrollOwedDto,
  type PayrollPaymentKind,
  type PayrollRatesDto,
  type PayrollRunDto,
  type PayrollRunListItemDto,
  type PayrollRunStatus,
  type PayrollTotalsDto,
} from '@tsm/shared';
import { z } from 'zod';
import { getAuth } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { AppError, invalidState, notFound, withFriendlyErrors } from '../lib/errors';
import { prisma, type Db, type Tx } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { dateFromIso, decimalString, isoDateOnly, optionalIso } from '../lib/serialize';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from '../services/audit';
import { monthEndDate } from '../services/depreciation';
import { nextDocumentNumber } from '../services/document-numbers';
import { emailConfigured, EMAIL_NOT_CONFIGURED, sendEmail } from '../services/email';
import { ledgerSettings, postToLedger, reverseFromSource, type PostingLine } from '../services/ledger-posting';
import { printAmount, renderLedgerPdf, type LedgerPrintable } from '../services/ledger-pdf';
import { longDate } from '../services/ledger-statements';
import { pdfCompany } from '../services/pdf-company';

/**
 * Payroll: employees, the rates PAYE and SSNIT are worked out with, the monthly run that
 * posts the salaries journal, payments of what it owes, staff loans, payslips and returns.
 * Mounted inside the ledger router, so only the Account Officer reaches it.
 */
export const booksPayrollRouter = Router();

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const ZERO = new Prisma.Decimal(0);
const today = () => isoDateOnly(new Date());
const monthOf = (d: Date | string) => (typeof d === 'string' ? d : isoDateOnly(d)).slice(0, 7);
const monthStart = (month: string) => dateFromIso(`${month}-01`);
const monthName = (month: string) => longDate(`${month}-01`).replace(/^1 /, '');
const label = (a: { code: string; name: string }) => `${a.code} ${a.name}`;
const sum = <T>(rows: T[], f: (r: T) => Prisma.Decimal.Value) => rows.reduce((s, r) => s.plus(D(f(r))), ZERO);

/** The employee's details as paid, kept on the run line. */
interface EmployeeSnapshot {
  number: string;
  fullName: string;
  jobTitle: string | null;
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
  ssnitExempt: boolean;
  juniorStaff: boolean;
}
type Allowance = { name: string; amount: string; taxable: boolean };

const employeeInclude = { branch: { select: { name: true } }, allowances: { orderBy: { name: 'asc' as const } } } satisfies Prisma.EmployeeInclude;
type EmployeeRow = Prisma.EmployeeGetPayload<{ include: typeof employeeInclude }>;

function snapshotOf(e: EmployeeRow): EmployeeSnapshot {
  return {
    number: e.number,
    fullName: e.fullName,
    jobTitle: e.jobTitle,
    branchName: e.branch?.name ?? null,
    email: e.email,
    ghanaCard: e.ghanaCard,
    ssnitNumber: e.ssnitNumber,
    tier2Trustee: e.tier2Trustee,
    payMethod: e.payMethod as PayMethod,
    bankName: e.bankName,
    bankBranch: e.bankBranch,
    accountName: e.accountName,
    accountNumber: e.accountNumber,
    resident: e.resident,
    ssnitExempt: e.ssnitExempt,
    juniorStaff: e.juniorStaff,
  };
}
const allowancesOf = (e: EmployeeRow): Allowance[] =>
  e.allowances.filter((a) => a.isActive).map((a) => ({ name: a.name, amount: decimalString(a.amount), taxable: a.taxable }));

/** On the payroll at some point in the month. */
const activeIn = (month: string): Prisma.EmployeeWhereInput => ({
  startDate: { lte: monthEndDate(month) },
  OR: [{ endDate: null }, { endDate: { gte: monthStart(month) } }],
});

// ── Rates ────────────────────────────────────────────────────────────────────

function ratesDto(r: { id: string; effectiveFrom: Date; note: string | null; rates: Prisma.JsonValue; _count?: { runs: number } }): PayrollRatesDto {
  return { id: r.id, effectiveFrom: isoDateOnly(r.effectiveFrom), note: r.note, rates: payrollRatesSchema.parse(r.rates), runs: r._count?.runs ?? 0 };
}

async function ratesFor(db: Db, month: string) {
  return db.payrollRates.findFirst({ where: { effectiveFrom: { lte: monthStart(month) } }, orderBy: { effectiveFrom: 'desc' } });
}

booksPayrollRouter.get('/payroll/rates', async (_req, res) => {
  const rows = await prisma.payrollRates.findMany({ orderBy: { effectiveFrom: 'desc' }, include: { _count: { select: { runs: true } } } });
  ok(res, rows.map(ratesDto));
});

booksPayrollRouter.post('/payroll/rates', async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(payrollRatesInputSchema, req.body);
  const row = await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        const r = await tx.payrollRates.create({
          data: { effectiveFrom: dateFromIso(input.effectiveFrom), note: input.note ?? null, rates: input.rates as Prisma.InputJsonValue, createdById: ctx.profileId },
        });
        await recordAudit(tx, actorFrom(req), { action: 'payroll_rates.created', entityType: 'payroll_rates', entityId: r.id, summary: `Payroll rates from ${input.effectiveFrom} added`, changes: { rates: input.rates } as Prisma.InputJsonValue });
        return r;
      }),
    { effectiveFrom: 'There are already rates from that date. Change those instead.' },
  );
  created(res, { id: row.id });
});

booksPayrollRouter.put('/payroll/rates/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(payrollRatesInputSchema, req.body);
  await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        const before = await tx.payrollRates.findUnique({ where: { id }, include: { _count: { select: { runs: true } } } });
        if (!before) throw notFound('Those rates');
        if (before._count.runs) throw invalidState('Payroll runs were worked out with these rates, so they can’t change. Add new rates from the date the change applies.');
        await tx.payrollRates.update({ where: { id }, data: { effectiveFrom: dateFromIso(input.effectiveFrom), note: input.note ?? null, rates: input.rates as Prisma.InputJsonValue } });
        await recordAudit(tx, actorFrom(req), { action: 'payroll_rates.updated', entityType: 'payroll_rates', entityId: id, summary: `Payroll rates from ${input.effectiveFrom} changed`, changes: { from: before.rates, to: input.rates } as Prisma.InputJsonValue });
      }),
    { effectiveFrom: 'There are already rates from that date.' },
  );
  ok(res, { id });
});

booksPayrollRouter.delete('/payroll/rates/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const before = await tx.payrollRates.findUnique({ where: { id }, include: { _count: { select: { runs: true } } } });
    if (!before) throw notFound('Those rates');
    if (before._count.runs) throw invalidState('Payroll runs used these rates, so they stay.');
    await tx.payrollRates.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), { action: 'payroll_rates.deleted', entityType: 'payroll_rates', entityId: id, summary: `Payroll rates from ${isoDateOnly(before.effectiveFrom)} deleted` });
  });
  ok(res, { id });
});

// ── Loans ────────────────────────────────────────────────────────────────────

const loanInclude = {
  employee: { select: { number: true, fullName: true } },
  paidFromAccount: { select: { code: true, name: true } },
  repayments: { select: { amount: true, line: { select: { run: { select: { status: true } } } } } },
} satisfies Prisma.EmployeeLoanInclude;
type LoanRow = Prisma.EmployeeLoanGetPayload<{ include: typeof loanInclude }>;

/** Repaid through approved runs only; a draft run's repayment isn't taken yet. */
const repaidOf = (l: LoanRow) => sum(l.repayments.filter((r) => r.line.run.status !== 'draft'), (r) => r.amount);

function loanDto(l: LoanRow): EmployeeLoanDto {
  const repaid = repaidOf(l);
  const balance = D(l.amount).minus(repaid);
  return {
    id: l.id,
    employeeId: l.employeeId,
    employeeNumber: l.employee.number,
    employeeName: l.employee.fullName,
    kind: l.kind as LoanKind,
    date: isoDateOnly(l.date),
    amount: decimalString(l.amount),
    monthlyRepayment: decimalString(l.monthlyRepayment),
    firstMonth: monthOf(l.firstMonth),
    paidFromLabel: label(l.paidFromAccount),
    repaid: decimalString(repaid),
    balance: decimalString(balance),
    status: l.cancelledAt ? 'cancelled' : balance.lte(0) ? 'cleared' : 'active',
    entryId: l.entryId,
    note: l.note,
    canCancel: !l.cancelledAt && repaid.isZero(),
  };
}

booksPayrollRouter.get('/payroll/loans', async (_req, res) => {
  const rows = await prisma.employeeLoan.findMany({ include: loanInclude, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
  ok(res, rows.map(loanDto));
});

booksPayrollRouter.post('/payroll/loans', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(employeeLoanInputSchema, req.body);
  const result = await prisma.$transaction(async (tx) => {
    const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee) throw notFound('The employee');
    const account = await tx.ledgerAccount.findUnique({ where: { id: input.paidFromAccountId } });
    if (!account || account.group !== 'bank_cash' || !account.isPosting) {
      throw new AppError('VALIDATION_FAILED', 'Choose the bank or cash account it was paid from.', { paidFromAccountId: 'Choose a bank or cash account.' });
    }
    const loan = await tx.employeeLoan.create({
      data: {
        employeeId: employee.id,
        kind: input.kind,
        date: dateFromIso(input.date),
        amount: D(input.amount),
        monthlyRepayment: D(input.monthlyRepayment),
        firstMonth: monthStart(input.firstMonth),
        paidFromAccountId: account.id,
        note: input.note ?? null,
        createdById: ctx.profileId,
      },
    });
    const what = `${LOAN_KIND_LABELS[input.kind]} to ${employee.fullName} (${employee.number})`;
    const entry = await postToLedger(tx, {
      source: 'payroll',
      sourceType: 'employee_loan',
      sourceId: loan.id,
      date: dateFromIso(input.date),
      currency: LEDGER_BASE_CURRENCY,
      actorId: ctx.profileId,
      memo: what,
      lines: [
        { account: 'staff_loans', debit: input.amount, description: what, branchId: employee.branchId },
        { account: { id: account.id }, credit: input.amount, description: what, branchId: employee.branchId },
      ],
    });
    if (entry) await tx.employeeLoan.update({ where: { id: loan.id }, data: { entryId: entry.id } });
    await recordAudit(tx, actorFrom(req), { action: 'employee_loan.created', entityType: 'employee', entityId: employee.id, summary: `${what}: ${input.amount}, ${input.monthlyRepayment} a month from ${input.firstMonth}` });
    return { id: loan.id };
  });
  created(res, result);
});

booksPayrollRouter.post('/payroll/loans/:id/cancel', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(300) }), req.body);
  await prisma.$transaction(async (tx) => {
    const loan = await tx.employeeLoan.findUnique({ where: { id }, include: loanInclude });
    if (!loan) throw notFound('The loan');
    if (loan.cancelledAt) throw invalidState('This loan is already cancelled.');
    if (!repaidOf(loan).isZero()) throw invalidState('Repayments have been taken from pay, so this loan can’t be cancelled.');
    // Take it out of a draft run that was going to deduct it.
    const items = await tx.payrollLineItem.findMany({ where: { loanId: id }, select: { id: true, lineId: true } });
    await tx.payrollLineItem.deleteMany({ where: { loanId: id } });
    for (const lineId of new Set(items.map((i) => i.lineId))) await recalcLine(tx, lineId);
    await reverseFromSource(tx, { source: 'payroll', sourceType: 'employee_loan', sourceId: id, date: new Date(`${today()}T00:00:00Z`), reason: `loan cancelled: ${reason}`, actorId: ctx.profileId });
    await tx.employeeLoan.update({ where: { id }, data: { cancelledAt: new Date() } });
    await recordAudit(tx, actorFrom(req), { action: 'employee_loan.cancelled', entityType: 'employee', entityId: loan.employeeId, summary: `${LOAN_KIND_LABELS[loan.kind as LoanKind]} of ${decimalString(loan.amount)} to ${loan.employee.fullName} cancelled: ${reason}` });
  });
  ok(res, { id });
});

// ── Employees ────────────────────────────────────────────────────────────────

async function loanBalances(db: Db, employeeIds?: string[]) {
  const loans = await db.employeeLoan.findMany({ where: { cancelledAt: null, ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) }, include: loanInclude });
  const out = new Map<string, Prisma.Decimal>();
  for (const l of loans) out.set(l.employeeId, (out.get(l.employeeId) ?? ZERO).plus(D(l.amount).minus(repaidOf(l))));
  return out;
}

function listItem(e: EmployeeRow, balance: Prisma.Decimal): EmployeeListItemDto {
  const end = e.endDate ? isoDateOnly(e.endDate) : null;
  return {
    id: e.id,
    number: e.number,
    fullName: e.fullName,
    branchName: e.branch?.name ?? null,
    jobTitle: e.jobTitle,
    payMethod: e.payMethod as PayMethod,
    basicSalary: decimalString(e.basicSalary),
    allowancesTotal: decimalString(sum(e.allowances.filter((a) => a.isActive), (a) => a.amount)),
    active: !end || end >= today(),
    startDate: isoDateOnly(e.startDate),
    endDate: end,
    missing: employeeMissing(e),
    loanBalance: decimalString(balance),
  };
}

booksPayrollRouter.get('/payroll/employees', async (_req, res) => {
  const rows = await prisma.employee.findMany({ include: employeeInclude, orderBy: [{ fullName: 'asc' }] });
  const balances = await loanBalances(prisma);
  ok(res, rows.map((e) => listItem(e, balances.get(e.id) ?? ZERO)));
});

async function employeeDto(db: Db, id: string): Promise<EmployeeDto> {
  const e = await db.employee.findUnique({ where: { id }, include: { ...employeeInclude, user: { select: { fullName: true } } } });
  if (!e) throw notFound('The employee');
  const [loans, lines] = await Promise.all([
    db.employeeLoan.findMany({ where: { employeeId: id }, include: loanInclude, orderBy: { date: 'desc' } }),
    db.payrollLine.findMany({ where: { employeeId: id }, include: { run: { select: { id: true, month: true, status: true } } }, orderBy: { run: { month: 'desc' } } }),
  ]);
  const loanDtos = loans.map(loanDto);
  return {
    ...listItem(e, sum(loanDtos.filter((l) => l.status === 'active'), (l) => l.balance)),
    branchId: e.branchId,
    email: e.email,
    phone: e.phone,
    ghanaCard: e.ghanaCard,
    ssnitNumber: e.ssnitNumber,
    tier2Trustee: e.tier2Trustee,
    bankName: e.bankName,
    bankBranch: e.bankBranch,
    accountName: e.accountName,
    accountNumber: e.accountNumber,
    resident: e.resident,
    ssnitExempt: e.ssnitExempt,
    juniorStaff: e.juniorStaff,
    userId: e.userId,
    userName: e.user?.fullName ?? null,
    notes: e.notes,
    allowances: e.allowances.map((a) => ({ id: a.id, name: a.name, amount: decimalString(a.amount), taxable: a.taxable, isActive: a.isActive })),
    loans: loanDtos,
    history: lines.map((l) => ({
      runId: l.run.id,
      month: monthOf(l.run.month),
      status: l.run.status as PayrollRunStatus,
      gross: decimalString(l.gross),
      employeeSsnit: decimalString(l.employeeSsnit),
      paye: decimalString(l.paye),
      deductions: decimalString(D(l.deductions).plus(D(l.loanRepayments))),
      net: decimalString(l.net),
    })),
  };
}

booksPayrollRouter.get('/payroll/employees/:id', async (req, res) => {
  ok(res, await employeeDto(prisma, parse(uuid, req.params.id)));
});

/** People who sign in, for linking an employee to a user account. */
booksPayrollRouter.get('/payroll/user-options', async (_req, res) => {
  const rows = await prisma.userProfile.findMany({ select: { id: true, fullName: true, employee: { select: { id: true } } }, orderBy: { fullName: 'asc' } });
  ok(res, rows.map((u) => ({ id: u.id, fullName: u.fullName, employeeId: u.employee?.id ?? null })));
});

const AUDITED_FIELDS = ['fullName', 'basicSalary', 'ghanaCard', 'ssnitNumber', 'tier2Trustee', 'payMethod', 'bankName', 'bankBranch', 'accountName', 'accountNumber', 'resident', 'ssnitExempt', 'juniorStaff', 'startDate', 'endDate', 'branchId'] as const;

function employeeData(input: z.output<typeof employeeInputSchema>) {
  return {
    fullName: input.fullName,
    branchId: input.branchId ?? null,
    jobTitle: input.jobTitle ?? null,
    email: input.email ?? null,
    phone: input.phone ?? null,
    startDate: dateFromIso(input.startDate),
    endDate: input.endDate ? dateFromIso(input.endDate) : null,
    ghanaCard: input.ghanaCard ?? null,
    ssnitNumber: input.ssnitNumber ?? null,
    tier2Trustee: input.tier2Trustee ?? null,
    payMethod: input.payMethod,
    bankName: input.payMethod === 'bank' ? (input.bankName ?? null) : null,
    bankBranch: input.payMethod === 'bank' ? (input.bankBranch ?? null) : null,
    accountName: input.payMethod === 'cash' ? null : (input.accountName ?? null),
    accountNumber: input.payMethod === 'cash' ? null : (input.accountNumber ?? null),
    basicSalary: D(input.basicSalary),
    resident: input.resident,
    ssnitExempt: input.ssnitExempt,
    juniorStaff: input.juniorStaff,
    userId: input.userId ?? null,
    notes: input.notes ?? null,
  };
}

const auditView = (e: Record<string, unknown>) =>
  Object.fromEntries(AUDITED_FIELDS.map((k) => [k, e[k] instanceof Date ? isoDateOnly(e[k] as Date) : e[k] === null || e[k] === undefined ? null : String(e[k])]));

booksPayrollRouter.post('/payroll/employees', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(employeeInputSchema, req.body);
  const id = await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        const data = employeeData(input);
        const e = await tx.employee.create({
          data: {
            ...data,
            number: await nextDocumentNumber(tx, 'employee'),
            createdById: ctx.profileId,
            allowances: { create: input.allowances.map((a) => ({ name: a.name, amount: D(a.amount), taxable: a.taxable, isActive: a.isActive })) },
          },
        });
        await recordAudit(tx, actorFrom(req), { action: 'employee.created', entityType: 'employee', entityId: e.id, summary: `Employee ${e.number} ${e.fullName} added`, changes: auditView(data) });
        return e.id;
      }),
    { userId: 'That user is already linked to another employee.' },
  );
  created(res, await employeeDto(prisma, id));
});

booksPayrollRouter.put('/payroll/employees/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(employeeInputSchema, req.body);
  await withFriendlyErrors(
    () =>
      prisma.$transaction(async (tx) => {
        const before = await tx.employee.findUnique({ where: { id }, include: { allowances: true } });
        if (!before) throw notFound('The employee');
        const data = employeeData(input);
        await tx.employee.update({ where: { id }, data });
        // Allowances are replaced as a set: runs keep their own copy, so nothing else points at them.
        await tx.employeeAllowance.deleteMany({ where: { employeeId: id } });
        if (input.allowances.length) {
          await tx.employeeAllowance.createMany({ data: input.allowances.map((a) => ({ employeeId: id, name: a.name, amount: D(a.amount), taxable: a.taxable, isActive: a.isActive })) });
        }
        const was = auditView(before as unknown as Record<string, unknown>);
        const now = auditView(data);
        const changed = AUDITED_FIELDS.filter((k) => was[k] !== now[k]);
        const allowancesBefore = before.allowances.map((a) => `${a.name} ${decimalString(a.amount)}${a.taxable ? '' : ' (not taxed)'}${a.isActive ? '' : ' (stopped)'}`).sort().join('; ');
        const allowancesAfter = input.allowances.map((a) => `${a.name} ${D(a.amount).toFixed(2)}${a.taxable ? '' : ' (not taxed)'}${a.isActive ? '' : ' (stopped)'}`).sort().join('; ');
        await recordAudit(tx, actorFrom(req), {
          action: 'employee.updated',
          entityType: 'employee',
          entityId: id,
          summary: `Employee ${before.number} ${data.fullName} changed${changed.length ? `: ${changed.join(', ')}` : ''}${allowancesBefore !== allowancesAfter ? `${changed.length ? ',' : ':'} allowances` : ''}`,
          changes: {
            ...Object.fromEntries(changed.map((k) => [k, { from: was[k], to: now[k] }])),
            ...(allowancesBefore !== allowancesAfter ? { allowances: { from: allowancesBefore, to: allowancesAfter } } : {}),
          },
        });
      }),
    { userId: 'That user is already linked to another employee.' },
  );
  ok(res, await employeeDto(prisma, id));
});

booksPayrollRouter.delete('/payroll/employees/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const e = await tx.employee.findUnique({ where: { id }, include: { _count: { select: { lines: true, loans: true } } } });
    if (!e) throw notFound('The employee');
    if (e._count.lines || e._count.loans) throw invalidState('This employee has been paid or has a loan, so the record stays. Enter their last day instead.');
    await tx.employee.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), { action: 'employee.deleted', entityType: 'employee', entityId: id, summary: `Employee ${e.number} ${e.fullName} deleted` });
  });
  ok(res, { id });
});

// ── Runs: building and working out ──────────────────────────────────────────

/** Bonus taxed at the flat rate earlier in the calendar year, from approved runs. */
async function bonusFlatThisYear(db: Db, employeeId: string, month: string) {
  const lines = await db.payrollLine.findMany({
    where: { employeeId, run: { status: { not: 'draft' }, month: { gte: dateFromIso(`${month.slice(0, 4)}-01-01`), lt: monthStart(month) } } },
    select: { calc: true },
  });
  return sum(lines, (l) => (l.calc as unknown as PayCalc).bonusFlat ?? '0').toFixed(2);
}

/** Work a line's figures out again from what it holds now. */
async function recalcLine(tx: Tx, lineId: string) {
  const line = await tx.payrollLine.findUniqueOrThrow({ where: { id: lineId }, include: { items: true, run: { include: { rates: true } } } });
  const snap = line.employee as unknown as EmployeeSnapshot;
  const month = monthOf(line.run.month);
  const input: PayInput = {
    basicSalary: decimalString(line.basicSalary),
    unpaidDays: D(line.unpaidDays).toFixed(2),
    workingDays: line.run.workingDays,
    allowances: line.allowances as unknown as Allowance[],
    items: line.items.map((i) => ({ kind: i.kind as PayrollItemKind, amount: decimalString(i.amount), taxable: i.taxable })),
    resident: snap.resident,
    ssnitExempt: snap.ssnitExempt,
    juniorStaff: snap.juniorStaff,
    bonusFlatThisYear: await bonusFlatThisYear(tx, line.employeeId, month),
  };
  const calc = calculatePay(input, payrollRatesSchema.parse(line.run.rates.rates));
  await tx.payrollLine.update({
    where: { id: lineId },
    data: {
      calc: calc as unknown as Prisma.InputJsonValue,
      gross: D(calc.gross),
      employeeSsnit: D(calc.employeeSsnit),
      employerSsnit: D(calc.employerSsnit),
      tier1: D(calc.tier1),
      tier2: D(calc.tier2),
      paye: D(calc.paye),
      loanRepayments: D(calc.loanRepayments),
      deductions: D(calc.deductions),
      net: D(calc.net),
    },
  });
}

const EMPTY_CALC = calculatePay(
  { basicSalary: '0', unpaidDays: '0', workingDays: 22, allowances: [], items: [], resident: true, ssnitExempt: true, juniorStaff: false, bonusFlatThisYear: '0' },
  payrollRatesSchema.parse({ payeBands: [{ width: null, rate: '0' }], ssnitEmployeeRate: '0', ssnitEmployerRate: '0', tier2Rate: '0', ssnitFloor: '0', ssnitCeiling: '1', bonusCapPercent: '0', bonusRate: '0', overtimeThresholdPercent: '0', overtimeLowRate: '0', overtimeHighRate: '0', nonResidentRate: '0' }),
);
const emptyFigures = { calc: EMPTY_CALC as unknown as Prisma.InputJsonValue, gross: ZERO, employeeSsnit: ZERO, employerSsnit: ZERO, tier1: ZERO, tier2: ZERO, paye: ZERO, loanRepayments: ZERO, deductions: ZERO, net: ZERO };

/** Loan repayments due in the month that a line doesn't have yet. */
async function dueRepayments(tx: Tx, employeeId: string, month: string) {
  const loans = await tx.employeeLoan.findMany({ where: { employeeId, cancelledAt: null, firstMonth: { lte: monthStart(month) } }, include: loanInclude, orderBy: { date: 'asc' } });
  return loans
    .map((l) => ({ loan: l, amount: Prisma.Decimal.min(D(l.monthlyRepayment), D(l.amount).minus(repaidOf(l))) }))
    .filter((x) => x.amount.gt(0));
}

/**
 * Bring a draft run in line with the employee records: add people who are on the payroll in
 * the month, drop those who aren't, take each person's current salary, allowances and details,
 * and add loan repayments that fell due. One-off items and unpaid days stay as entered.
 */
async function syncRun(tx: Tx, runId: string) {
  const run = await tx.payrollRun.findUniqueOrThrow({ where: { id: runId }, include: { lines: { include: { items: true } } } });
  const month = monthOf(run.month);
  const employees = await tx.employee.findMany({ where: activeIn(month), include: employeeInclude });
  const keep = new Set(employees.map((e) => e.id));
  const gone = run.lines.filter((l) => !keep.has(l.employeeId)).map((l) => l.id);
  if (gone.length) await tx.payrollLine.deleteMany({ where: { id: { in: gone } } });
  const byEmployee = new Map(run.lines.map((l) => [l.employeeId, l]));
  for (const e of employees) {
    const data = {
      branchId: e.branchId,
      basicSalary: D(e.basicSalary),
      allowances: allowancesOf(e) as unknown as Prisma.InputJsonValue,
      employee: snapshotOf(e) as unknown as Prisma.InputJsonValue,
    };
    let line = byEmployee.get(e.id);
    if (line) await tx.payrollLine.update({ where: { id: line.id }, data });
    else line = { ...(await tx.payrollLine.create({ data: { runId, employeeId: e.id, ...data, ...emptyFigures } })), items: [] };
    const has = new Set(line.items.filter((i) => i.loanId).map((i) => i.loanId));
    const due = (await dueRepayments(tx, e.id, month)).filter((d) => !has.has(d.loan.id));
    if (due.length) {
      await tx.payrollLineItem.createMany({
        data: due.map((d) => ({ lineId: line.id, kind: 'loan', loanId: d.loan.id, taxable: false, amount: d.amount, description: `${LOAN_KIND_LABELS[d.loan.kind as LoanKind]} repayment` })),
      });
    }
    await recalcLine(tx, line.id);
  }
}

/** The month a new run is for, or why one can't start. */
async function nextRun(db: Db): Promise<PayrollNextRunDto> {
  const last = await db.payrollRun.findFirst({ orderBy: { month: 'desc' } });
  const thisMonth = today().slice(0, 7);
  let month: string;
  if (last) {
    const [y, m] = monthOf(last.month).split('-').map(Number) as [number, number];
    month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  } else {
    month = thisMonth;
  }
  const [rates, activeEmployees] = await Promise.all([ratesFor(db, month), db.employee.count({ where: activeIn(month) })]);
  let blockedBy: string | null = null;
  if (last && last.status === 'draft') blockedBy = `The ${monthName(monthOf(last.month))} run is still a draft. Approve or delete it first.`;
  else if (!rates) blockedBy = `No payroll rates apply to ${monthName(month)}. Add them under Payroll settings.`;
  else if (!activeEmployees) blockedBy = 'Nobody is on the payroll for that month. Add employees first.';
  return { month, blockedBy, ratesFrom: rates ? isoDateOnly(rates.effectiveFrom) : null, activeEmployees };
}

booksPayrollRouter.get('/payroll/next', async (_req, res) => {
  ok(res, await nextRun(prisma));
});

booksPayrollRouter.post('/payroll/runs', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const input = parse(payrollRunCreateSchema, req.body);
  const id = await withFriendlyErrors(
    () =>
      prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM ledger_settings WHERE id = 1 FOR UPDATE`;
          const last = await tx.payrollRun.findFirst({ orderBy: { month: 'desc' } });
          const next = await nextRun(tx);
          if (last && input.month !== next.month) throw invalidState(`Payroll runs month by month. The next one is for ${monthName(next.month)}.`);
          if (!last && input.month > today().slice(0, 7)) throw invalidState('A run can’t be started for a month that hasn’t begun.');
          if (last?.status === 'draft') throw invalidState(next.blockedBy!);
          const rates = await ratesFor(tx, input.month);
          if (!rates) throw invalidState(`No payroll rates apply to ${monthName(input.month)}. Add them under Payroll settings.`);
          const run = await tx.payrollRun.create({
            data: {
              number: await nextDocumentNumber(tx, 'payroll', { date: monthStart(input.month) }),
              month: monthStart(input.month),
              payDate: dateFromIso(input.payDate),
              workingDays: input.workingDays,
              ratesId: rates.id,
              createdById: ctx.profileId,
            },
          });
          await syncRun(tx, run.id);
          const count = await tx.payrollLine.count({ where: { runId: run.id } });
          if (!count) throw invalidState('Nobody is on the payroll for that month. Add employees first.');
          await recordAudit(tx, actorFrom(req), { action: 'payroll.created', entityType: 'payroll_run', entityId: run.id, summary: `Payroll ${run.number} for ${monthName(input.month)} started with ${count} employees` });
          return run.id;
        },
        { timeout: 60_000 },
      ),
    { month: 'There is already a run for that month.' },
  );
  created(res, { id });
});

booksPayrollRouter.get('/payroll/runs', async (_req, res) => {
  const runs = await prisma.payrollRun.findMany({
    orderBy: { month: 'desc' },
    take: 120,
    include: { lines: { select: { gross: true, paye: true, net: true } }, payments: { select: { amount: true } } },
  });
  const entries = await prisma.journalEntry.findMany({ where: { id: { in: runs.map((r) => r.entryId).filter((x): x is string => Boolean(x)) } }, select: { id: true, number: true } });
  const number = new Map(entries.map((e) => [e.id, e.number]));
  const all = await Promise.all(runs.map((r) => owedFor(prisma, r.id)));
  const dto: PayrollRunListItemDto[] = runs.map((r, i) => ({
    id: r.id,
    number: r.number,
    month: monthOf(r.month),
    status: r.status as PayrollRunStatus,
    payDate: isoDateOnly(r.payDate),
    employees: r.lines.length,
    gross: decimalString(sum(r.lines, (l) => l.gross)),
    paye: decimalString(sum(r.lines, (l) => l.paye)),
    net: decimalString(sum(r.lines, (l) => l.net)),
    outstanding: r.status === 'draft' ? '0.00' : decimalString(sum(all[i]!, (o) => o.outstanding)),
    entryId: r.entryId,
    entryNumber: r.entryId ? (number.get(r.entryId) ?? null) : null,
  }));
  ok(res, dto);
});

function totalsOf(lines: { calc: PayCalc }[]): PayrollTotalsDto {
  const t = (f: (c: PayCalc) => string) => decimalString(sum(lines, (l) => f(l.calc)));
  return {
    employees: lines.length,
    basicEarned: t((c) => c.basicEarned),
    allowances: decimalString(sum(lines, (l) => D(l.calc.taxableAllowances).plus(D(l.calc.nonTaxableAllowances)))),
    overtime: t((c) => c.overtime),
    bonus: t((c) => c.bonus),
    otherEarnings: decimalString(sum(lines, (l) => D(l.calc.otherEarnings).plus(D(l.calc.nonTaxableEarnings)))),
    gross: t((c) => c.gross),
    employeeSsnit: t((c) => c.employeeSsnit),
    employerSsnit: t((c) => c.employerSsnit),
    tier1: t((c) => c.tier1),
    tier2: t((c) => c.tier2),
    paye: t((c) => c.paye),
    loanRepayments: t((c) => c.loanRepayments),
    deductions: t((c) => c.deductions),
    net: t((c) => c.net),
    employerCost: decimalString(sum(lines, (l) => D(l.calc.gross).plus(D(l.calc.employerSsnit)))),
  };
}

/** What an approved run owes, by kind, less what has been paid. */
async function owedFor(db: Db, runId: string): Promise<PayrollOwedDto[]> {
  const run = await db.payrollRun.findUniqueOrThrow({
    where: { id: runId },
    include: { lines: { select: { net: true, paye: true, tier1: true, tier2: true, deductions: true } }, payments: { select: { kind: true, amount: true } } },
  });
  const month = monthOf(run.month);
  const totals: Record<PayrollPaymentKind, Prisma.Decimal> = {
    net: sum(run.lines, (l) => l.net),
    paye: sum(run.lines, (l) => l.paye),
    tier1: sum(run.lines, (l) => l.tier1),
    tier2: sum(run.lines, (l) => l.tier2),
    deductions: sum(run.lines, (l) => l.deductions),
  };
  return PAYROLL_PAYMENT_KINDS.filter((k) => totals[k].gt(0)).map((kind) => {
    const paid = sum(run.payments.filter((p) => p.kind === kind), (p) => p.amount);
    return {
      kind,
      label: PAYROLL_PAYMENT_KIND_LABELS[kind],
      total: decimalString(totals[kind]),
      paid: decimalString(paid),
      outstanding: decimalString(Prisma.Decimal.max(totals[kind].minus(paid), ZERO)),
      dueDate: payrollDueDate(kind, month, isoDateOnly(run.payDate)),
    };
  });
}

async function runDto(db: Db, id: string): Promise<PayrollRunDto> {
  const run = await db.payrollRun.findUnique({
    where: { id },
    include: {
      rates: { include: { _count: { select: { runs: true } } } },
      lines: { include: { items: { orderBy: { kind: 'asc' } }, branch: { select: { name: true } } } },
      payments: { include: { account: { select: { code: true, name: true } } }, orderBy: { date: 'asc' } },
    },
  });
  if (!run) throw notFound('The payroll run');
  const month = monthOf(run.month);
  const [previous, approver, owed] = await Promise.all([
    db.payrollRun.findFirst({ where: { month: { lt: run.month } }, orderBy: { month: 'desc' }, include: { lines: { select: { employeeId: true, gross: true } } } }),
    run.approvedById ? db.userProfile.findUnique({ where: { id: run.approvedById }, select: { fullName: true } }) : null,
    owedFor(db, id),
  ]);
  const entryIds = [run.entryId, ...run.payments.map((p) => p.entryId)].filter((x): x is string => Boolean(x));
  const entries = await db.journalEntry.findMany({ where: { id: { in: entryIds } }, select: { id: true, number: true } });
  const number = new Map(entries.map((e) => [e.id, e.number]));
  const prevGross = new Map(previous?.lines.map((l) => [l.employeeId, D(l.gross)]) ?? []);

  const lines: PayrollLineDto[] = run.lines
    .map((l) => {
      const snap = l.employee as unknown as EmployeeSnapshot;
      const calc = l.calc as unknown as PayCalc;
      const prev = prevGross.get(l.employeeId) ?? null;
      const flags: string[] = [];
      const negative = D(calc.net).lt(0);
      if (negative) flags.push('Net pay is below zero');
      flags.push(...employeeMissing(snap).map((m) => `No ${m.charAt(0).toLowerCase()}${m.slice(1)}`));
      if (prev && prev.gt(0) && D(calc.gross).minus(prev).abs().gt(prev.mul(0.2))) flags.push('Pay changed by more than 20% from last month');
      return {
        id: l.id,
        employeeId: l.employeeId,
        employeeNumber: snap.number,
        fullName: snap.fullName,
        jobTitle: snap.jobTitle,
        branchId: l.branchId,
        branchName: l.branch?.name ?? null,
        email: snap.email,
        ghanaCard: snap.ghanaCard,
        ssnitNumber: snap.ssnitNumber,
        tier2Trustee: snap.tier2Trustee,
        payMethod: snap.payMethod,
        bankName: snap.bankName,
        bankBranch: snap.bankBranch,
        accountName: snap.accountName,
        accountNumber: snap.accountNumber,
        resident: snap.resident,
        basicSalary: decimalString(l.basicSalary),
        unpaidDays: D(l.unpaidDays).toFixed(2).replace(/\.00$/, ''),
        allowances: l.allowances as unknown as Allowance[],
        items: l.items.map((i) => ({ id: i.id, kind: i.kind as PayrollItemKind, description: i.description, amount: decimalString(i.amount), taxable: i.taxable, loanId: i.loanId })),
        calc,
        previousGross: prev ? decimalString(prev) : null,
        flags,
        blocking: negative,
        emailedAt: optionalIso(l.emailedAt),
      };
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  const branches = new Map<string, PayrollLineDto[]>();
  for (const l of lines) branches.set(l.branchName ?? 'No branch', [...(branches.get(l.branchName ?? 'No branch') ?? []), l]);

  let outOfDate = false;
  if (run.status === 'draft') {
    const employees = await db.employee.findMany({ where: activeIn(month), include: employeeInclude });
    const byId = new Map(run.lines.map((l) => [l.employeeId, l]));
    outOfDate =
      employees.length !== run.lines.length ||
      employees.some((e) => {
        const l = byId.get(e.id);
        return (
          !l ||
          !D(l.basicSalary).eq(D(e.basicSalary)) ||
          JSON.stringify(l.allowances) !== JSON.stringify(allowancesOf(e)) ||
          JSON.stringify(l.employee) !== JSON.stringify(snapshotOf(e)) ||
          l.branchId !== e.branchId
        );
      });
  }

  const totals = totalsOf(lines);
  return {
    id: run.id,
    number: run.number,
    month,
    status: run.status as PayrollRunStatus,
    payDate: isoDateOnly(run.payDate),
    workingDays: run.workingDays,
    employees: lines.length,
    gross: totals.gross,
    paye: totals.paye,
    net: totals.net,
    outstanding: run.status === 'draft' ? '0.00' : decimalString(sum(owed, (o) => o.outstanding)),
    entryId: run.entryId,
    entryNumber: run.entryId ? (number.get(run.entryId) ?? null) : null,
    rates: ratesDto(run.rates),
    lines,
    totals,
    byBranch: [...branches.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([branchName, ls]) => ({ branchName, ...totalsOf(ls) })),
    owed: run.status === 'draft' ? [] : owed,
    payments: run.payments.map((p) => ({
      id: p.id,
      kind: p.kind as PayrollPaymentKind,
      date: isoDateOnly(p.date),
      amount: decimalString(p.amount),
      accountLabel: label(p.account),
      reference: p.reference,
      entryId: p.entryId,
      entryNumber: p.entryId ? (number.get(p.entryId) ?? null) : null,
    })),
    approvedAt: optionalIso(run.approvedAt),
    approvedByName: approver?.fullName ?? null,
    canEdit: run.status === 'draft',
    canReopen: run.status !== 'draft' && run.payments.length === 0,
    canDelete: run.status === 'draft',
    outOfDate,
  };
}

booksPayrollRouter.get('/payroll/runs/:id', async (req, res) => {
  ok(res, await runDto(prisma, parse(uuid, req.params.id)));
});

async function draftRun(tx: Tx, id: string) {
  const run = await tx.payrollRun.findUnique({ where: { id } });
  if (!run) throw notFound('The payroll run');
  if (run.status !== 'draft') throw invalidState('This run is approved. Reopen it to make changes.');
  return run;
}

booksPayrollRouter.put('/payroll/runs/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(payrollRunUpdateSchema, req.body);
  await prisma.$transaction(
    async (tx) => {
      const run = await draftRun(tx, id);
      await tx.payrollRun.update({ where: { id }, data: { payDate: dateFromIso(input.payDate), workingDays: input.workingDays } });
      if (run.workingDays !== input.workingDays) {
        const lines = await tx.payrollLine.findMany({ where: { runId: id }, select: { id: true } });
        for (const l of lines) await recalcLine(tx, l.id);
      }
      await recordAudit(tx, actorFrom(req), { action: 'payroll.updated', entityType: 'payroll_run', entityId: id, summary: `Payroll ${run.number}: pay date ${input.payDate}, ${input.workingDays} working days` });
    },
    { timeout: 60_000 },
  );
  ok(res, await runDto(prisma, id));
});

booksPayrollRouter.post('/payroll/runs/:id/refresh', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(
    async (tx) => {
      const run = await draftRun(tx, id);
      const month = monthOf(run.month);
      // Rates may have been added for the month since the run started.
      const rates = await ratesFor(tx, month);
      if (rates && rates.id !== run.ratesId) await tx.payrollRun.update({ where: { id }, data: { ratesId: rates.id } });
      await syncRun(tx, id);
      await recordAudit(tx, actorFrom(req), { action: 'payroll.refreshed', entityType: 'payroll_run', entityId: id, summary: `Payroll ${run.number} brought up to date with the employee records` });
    },
    { timeout: 60_000 },
  );
  ok(res, await runDto(prisma, id));
});

booksPayrollRouter.put('/payroll/runs/:id/lines/:lineId', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const lineId = parse(uuid, req.params.lineId);
  const input = parse(payrollLineUpdateSchema, req.body);
  await prisma.$transaction(async (tx) => {
    const run = await draftRun(tx, id);
    const line = await tx.payrollLine.findUnique({ where: { id: lineId }, include: { items: true } });
    if (!line || line.runId !== id) throw notFound('That employee’s pay');
    if (D(input.unpaidDays).gt(run.workingDays)) {
      throw new AppError('VALIDATION_FAILED', 'More unpaid days than working days.', { unpaidDays: `The month has ${run.workingDays} working days.` });
    }
    // Loan repayments can be changed or skipped for the month, never added by hand or over the balance.
    for (const [i, item] of input.items.entries()) {
      if (item.kind !== 'loan') continue;
      const loan = await tx.employeeLoan.findUnique({ where: { id: item.loanId! }, include: loanInclude });
      if (!loan || loan.employeeId !== line.employeeId || loan.cancelledAt) {
        throw new AppError('VALIDATION_FAILED', 'That loan isn’t this employee’s.', { [`items.${i}.kind`]: 'Not this employee’s loan.' });
      }
      if (D(item.amount).gt(D(loan.amount).minus(repaidOf(loan)))) {
        throw new AppError('VALIDATION_FAILED', 'More than the loan’s balance.', { [`items.${i}.amount`]: `The balance is ${D(loan.amount).minus(repaidOf(loan)).toFixed(2)}.` });
      }
    }
    await tx.payrollLineItem.deleteMany({ where: { lineId } });
    const items = input.items.filter((i) => D(i.amount).gt(0) || i.kind === 'loan');
    if (items.length) {
      await tx.payrollLineItem.createMany({
        data: items.map((i) => ({ lineId, kind: i.kind, description: i.description, amount: D(i.amount), taxable: i.kind === 'earning' ? i.taxable : i.kind !== 'deduction' && i.kind !== 'loan', loanId: i.loanId ?? null })),
      });
    }
    await tx.payrollLine.update({ where: { id: lineId }, data: { unpaidDays: D(input.unpaidDays) } });
    await recalcLine(tx, lineId);
    const snap = line.employee as unknown as EmployeeSnapshot;
    const summary = items.map((i) => `${PAYROLL_ITEM_KIND_LABELS[i.kind]} ${D(i.amount).toFixed(2)} (${i.description})`).join('; ');
    await recordAudit(tx, actorFrom(req), {
      action: 'payroll.line_updated',
      entityType: 'payroll_run',
      entityId: id,
      summary: `Payroll ${run.number}, ${snap.fullName}: ${input.unpaidDays} unpaid days${summary ? `; ${summary}` : ''}`,
    });
  });
  ok(res, await runDto(prisma, id));
});

booksPayrollRouter.delete('/payroll/runs/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const run = await draftRun(tx, id);
    const later = await tx.payrollRun.count({ where: { month: { gt: run.month } } });
    if (later) throw invalidState('Only the latest run can be deleted.');
    await tx.payrollRun.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), { action: 'payroll.deleted', entityType: 'payroll_run', entityId: id, summary: `Draft payroll ${run.number} for ${monthName(monthOf(run.month))} deleted` });
  });
  ok(res, { id });
});

// ── Approval, reopening and payments ────────────────────────────────────────

/** The salaries journal for a run, split by branch. */
export function payrollJournalLines(lines: { branchId: string | null; calc: PayCalc }[], month: string): PostingLine[] {
  const branches = new Map<string | null, PayCalc[]>();
  for (const l of lines) branches.set(l.branchId, [...(branches.get(l.branchId) ?? []), l.calc]);
  const out: PostingLine[] = [];
  const what = `Payroll ${monthName(month)}`;
  for (const [branchId, calcs] of branches) {
    const t = (f: (c: PayCalc) => string) => sum(calcs, f);
    const add = (account: LedgerSystemKey, side: 'debit' | 'credit', amount: Prisma.Decimal, description: string) => {
      if (amount.gt(0)) out.push({ account, [side]: amount, description: `${what}: ${description}`, branchId });
    };
    add('salaries_expense', 'debit', t((c) => c.gross), 'gross pay');
    add('ssnit_employer', 'debit', t((c) => c.employerSsnit), 'employer SSNIT');
    add('salaries_payable', 'credit', t((c) => c.net), 'net pay');
    add('paye_payable', 'credit', t((c) => c.paye), 'PAYE');
    add('ssnit_payable', 'credit', t((c) => c.tier1), 'SSNIT Tier 1');
    add('tier2_payable', 'credit', t((c) => c.tier2), 'Tier 2 pension');
    add('staff_loans', 'credit', t((c) => c.loanRepayments), 'loan and advance repayments');
    add('payroll_deductions', 'credit', t((c) => c.deductions), 'other deductions');
  }
  return out;
}

const PAYMENT_ACCOUNT: Record<PayrollPaymentKind, LedgerSystemKey> = {
  net: 'salaries_payable',
  paye: 'paye_payable',
  tier1: 'ssnit_payable',
  tier2: 'tier2_payable',
  deductions: 'payroll_deductions',
};

async function checkNotLocked(tx: Tx, date: Date, what: string) {
  const settings = await ledgerSettings(tx);
  if (settings?.lockedUntil && date <= settings.lockedUntil) throw invalidState(`The books are locked to ${isoDateOnly(settings.lockedUntil)}. Reopen the period to ${what}.`);
}

booksPayrollRouter.post('/payroll/runs/:id/approve', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(
    async (tx) => {
      const run = await draftRun(tx, id);
      const month = monthOf(run.month);
      const earlierDraft = await tx.payrollRun.count({ where: { month: { lt: run.month }, status: 'draft' } });
      if (earlierDraft) throw invalidState('An earlier month’s run is still a draft. Approve it first.');
      // Work everything out once more, so the journal matches the figures shown.
      const ids = await tx.payrollLine.findMany({ where: { runId: id }, select: { id: true } });
      for (const l of ids) await recalcLine(tx, l.id);
      const lines = await tx.payrollLine.findMany({ where: { runId: id }, select: { branchId: true, calc: true, net: true, employee: true } });
      if (!lines.length) throw invalidState('The run has nobody on it.');
      const negative = lines.filter((l) => D(l.net).lt(0));
      if (negative.length) {
        throw invalidState(`Net pay is below zero for ${negative.map((l) => (l.employee as unknown as EmployeeSnapshot).fullName).join(', ')}. Reduce their deductions or repayments first.`);
      }
      const postingId = randomUUID();
      const entry = await postToLedger(tx, {
        source: 'payroll',
        sourceType: 'payroll_run',
        sourceId: postingId,
        date: monthEndDate(month),
        currency: LEDGER_BASE_CURRENCY,
        actorId: ctx.profileId,
        memo: `Payroll ${run.number} for ${monthName(month)}`,
        reference: run.number,
        lines: payrollJournalLines(lines.map((l) => ({ branchId: l.branchId, calc: l.calc as unknown as PayCalc })), month),
      });
      await tx.payrollRun.update({ where: { id }, data: { status: 'approved', postingId, entryId: entry?.id ?? null, approvedById: ctx.profileId, approvedAt: new Date() } });
      const net = sum(lines, (l) => l.net);
      await recordAudit(tx, actorFrom(req), { action: 'payroll.approved', entityType: 'payroll_run', entityId: id, summary: `Payroll ${run.number} for ${monthName(month)} approved: ${lines.length} employees, net pay ${net.toFixed(2)}` });
    },
    { timeout: 60_000 },
  );
  ok(res, await runDto(prisma, id));
});

booksPayrollRouter.post('/payroll/runs/:id/reopen', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(300) }), req.body);
  await prisma.$transaction(async (tx) => {
    const run = await tx.payrollRun.findUnique({ where: { id }, include: { _count: { select: { payments: true } } } });
    if (!run) throw notFound('The payroll run');
    if (run.status === 'draft') throw invalidState('This run is already a draft.');
    if (run._count.payments) throw invalidState('Payments have been recorded against this run. Remove them first, or correct it in next month’s run.');
    const later = await tx.payrollRun.count({ where: { month: { gt: run.month } } });
    if (later) throw invalidState('A later month has been run, so this one can’t be reopened. Correct it in the latest run.');
    const month = monthOf(run.month);
    await checkNotLocked(tx, monthEndDate(month), `reopen ${monthName(month)}`);
    if (run.postingId) {
      await reverseFromSource(tx, { source: 'payroll', sourceType: 'payroll_run', sourceId: run.postingId, date: monthEndDate(month), reason: `payroll reopened: ${reason}`, actorId: ctx.profileId });
    }
    await tx.payrollRun.update({ where: { id }, data: { status: 'draft', postingId: null, entryId: null, approvedById: null, approvedAt: null } });
    await recordAudit(tx, actorFrom(req), { action: 'payroll.reopened', entityType: 'payroll_run', entityId: id, summary: `Payroll ${run.number} for ${monthName(month)} reopened: ${reason}` });
  });
  ok(res, await runDto(prisma, id));
});

async function settleStatus(tx: Tx, runId: string) {
  const owed = await owedFor(tx, runId);
  const status = owed.every((o) => D(o.outstanding).isZero()) ? 'paid' : 'approved';
  await tx.payrollRun.update({ where: { id: runId }, data: { status } });
}

booksPayrollRouter.post('/payroll/runs/:id/payments', idempotent, async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const input = parse(payrollPaymentSchema, req.body);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${id}::uuid FOR UPDATE`;
    const run = await tx.payrollRun.findUnique({ where: { id } });
    if (!run) throw notFound('The payroll run');
    if (run.status === 'draft') throw invalidState('Approve the run before recording payments.');
    const owed = (await owedFor(tx, id)).find((o) => o.kind === input.kind);
    if (!owed || D(owed.outstanding).isZero()) throw invalidState(`Nothing is owed for ${PAYROLL_PAYMENT_KIND_LABELS[input.kind].toLowerCase()} on this run.`);
    if (D(input.amount).gt(D(owed.outstanding))) {
      throw new AppError('VALIDATION_FAILED', 'More than is owed.', { amount: `${owed.outstanding} is still owed.` });
    }
    const account = await tx.ledgerAccount.findUnique({ where: { id: input.accountId } });
    if (!account || account.group !== 'bank_cash' || !account.isPosting) {
      throw new AppError('VALIDATION_FAILED', 'Choose the bank or cash account it was paid from.', { accountId: 'Choose a bank or cash account.' });
    }
    const payment = await tx.payrollPayment.create({
      data: { runId: id, kind: input.kind, date: dateFromIso(input.date), amount: D(input.amount), accountId: account.id, reference: input.reference ?? null, createdById: ctx.profileId },
    });
    const what = `${PAYROLL_PAYMENT_KIND_LABELS[input.kind]}, payroll ${run.number} (${monthName(monthOf(run.month))})`;
    const entry = await postToLedger(tx, {
      source: 'payroll',
      sourceType: 'payroll_payment',
      sourceId: payment.id,
      date: dateFromIso(input.date),
      currency: LEDGER_BASE_CURRENCY,
      actorId: ctx.profileId,
      memo: what,
      reference: input.reference ?? run.number,
      lines: [
        { account: PAYMENT_ACCOUNT[input.kind], debit: input.amount, description: what },
        { account: { id: account.id }, credit: input.amount, description: what },
      ],
    });
    if (entry) await tx.payrollPayment.update({ where: { id: payment.id }, data: { entryId: entry.id } });
    await settleStatus(tx, id);
    await recordAudit(tx, actorFrom(req), { action: 'payroll.payment_recorded', entityType: 'payroll_run', entityId: id, summary: `${what}: ${D(input.amount).toFixed(2)} from ${label(account)}` });
  });
  ok(res, await runDto(prisma, id));
});

booksPayrollRouter.delete('/payroll/runs/:id/payments/:paymentId', async (req, res) => {
  const ctx = getAuth(req);
  const id = parse(uuid, req.params.id);
  const paymentId = parse(uuid, req.params.paymentId);
  await prisma.$transaction(async (tx) => {
    const payment = await tx.payrollPayment.findUnique({ where: { id: paymentId }, include: { run: true } });
    if (!payment || payment.runId !== id) throw notFound('That payment');
    await checkNotLocked(tx, payment.date, 'remove this payment');
    await reverseFromSource(tx, { source: 'payroll', sourceType: 'payroll_payment', sourceId: paymentId, date: payment.date, reason: 'payroll payment removed', actorId: ctx.profileId });
    await tx.payrollPayment.delete({ where: { id: paymentId } });
    await settleStatus(tx, id);
    await recordAudit(tx, actorFrom(req), { action: 'payroll.payment_removed', entityType: 'payroll_run', entityId: id, summary: `${PAYROLL_PAYMENT_KIND_LABELS[payment.kind as PayrollPaymentKind]} of ${decimalString(payment.amount)} on payroll ${payment.run.number} removed` });
  });
  ok(res, await runDto(prisma, id));
});

// ── Payslips and printed reports ────────────────────────────────────────────

function payslipPrintable(run: PayrollRunDto, l: PayrollLineDto): LedgerPrintable {
  const c = l.calc;
  const rows: LedgerPrintable['rows'] = [];
  const row = (text: string, amount: string, style: LedgerPrintable['rows'][number]['style'] = 'line') => rows.push({ cells: [text, printAmount(amount)], style });
  rows.push({ cells: ['Earnings', ''], style: 'heading' });
  row('Basic salary', c.basicSalary);
  if (D(c.unpaidDeduction).gt(0)) row(`Less unpaid leave (${l.unpaidDays} days)`, `-${c.unpaidDeduction}`, 'detail');
  for (const a of l.allowances) row(`${a.name}${a.taxable ? '' : ' (not taxed)'}`, a.amount);
  for (const i of l.items.filter((x) => x.kind === 'earning' || x.kind === 'overtime' || x.kind === 'bonus')) row(`${i.description}${i.kind === 'earning' && !i.taxable ? ' (not taxed)' : ''}`, i.amount);
  row('Gross pay', c.gross, 'subtotal');
  rows.push({ cells: ['Deductions', ''], style: 'heading' });
  if (D(c.employeeSsnit).gt(0)) row('SSNIT (employee 5.5%)', c.employeeSsnit);
  row('Income tax (PAYE)', c.paye);
  for (const i of l.items.filter((x) => x.kind === 'loan' || x.kind === 'deduction')) row(i.description, i.amount);
  row('Total deductions', c.totalDeductions, 'subtotal');
  row('Net pay', c.net, 'total');
  rows.push({ cells: ['Employer contributions (not deducted from pay)', ''], style: 'heading' });
  row('SSNIT employer contribution', c.employerSsnit, 'detail');
  row('Of which Tier 2 pension', c.tier2, 'muted');
  const pay =
    l.payMethod === 'cash'
      ? 'Paid in cash'
      : `${PAY_METHOD_LABELS[l.payMethod]}: ${[l.bankName, l.bankBranch].filter(Boolean).join(', ')}${l.bankName ? ' ' : ''}${maskAccount(l.accountNumber) ?? ''}`;
  return {
    title: 'Payslip',
    subtitle: `${l.fullName} — ${monthName(run.month)}`,
    meta: [
      ['Employee', `${l.employeeNumber} ${l.fullName}`],
      ['Position', l.jobTitle ?? '—'],
      ['Pay period', monthName(run.month)],
      ['Pay date', longDate(run.payDate)],
    ],
    columns: [
      { label: 'Item', align: 'left', weight: 3 },
      { label: 'GHS', align: 'right', weight: 1 },
    ],
    rows,
    notes: [
      `Ghana Card: ${l.ghanaCard ?? 'not recorded'}. SSNIT number: ${l.ssnitNumber ?? 'not recorded'}.${l.tier2Trustee ? ` Tier 2 trustee: ${l.tier2Trustee}.` : ''}`,
      pay,
      `Chargeable income ${printAmount(c.chargeable)}.${D(c.bonusFlatTax).gt(0) ? ` Bonus of ${printAmount(c.bonusFlat)} taxed at the flat rate.` : ''}${D(c.overtimeTax).gt(0) ? ` Overtime tax ${printAmount(c.overtimeTax)}.` : ''} Worked out with the payroll rates from ${longDate(run.rates.effectiveFrom)}.`,
      `Payroll ${run.number}.`,
    ],
  };
}

function sendPdf(res: Response, pdf: Buffer, filename: string) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
}

async function lineOf(runId: string, lineId: string) {
  const run = await runDto(prisma, runId);
  const line = run.lines.find((l) => l.id === lineId);
  if (!line) throw notFound('That payslip');
  return { run, line };
}

booksPayrollRouter.get('/payroll/runs/:id/lines/:lineId/payslip', async (req, res) => {
  const { run, line } = await lineOf(parse(uuid, req.params.id), parse(uuid, req.params.lineId));
  const pdf = await renderLedgerPdf(payslipPrintable(run, line), await pdfCompany('Payslip'));
  sendPdf(res, pdf, `Payslip-${line.employeeNumber}-${run.month}.pdf`);
});

async function emailPayslip(req: Request, run: PayrollRunDto, line: PayrollLineDto, message: string | null | undefined) {
  if (!line.email) throw invalidState(`${line.fullName} has no email address on their record.`);
  const company = await pdfCompany('Payslip');
  const pdf = await renderLedgerPdf(payslipPrintable(run, line), company);
  const intro = message?.trim() || `Dear ${line.fullName},\n\nPlease find attached your payslip for ${monthName(run.month)}. Your net pay is GHS ${printAmount(line.calc.net)}, paid on ${longDate(run.payDate)}.`;
  await sendEmail({
    to: line.email,
    toName: line.fullName,
    subject: `Your payslip for ${monthName(run.month)}`,
    text: `${intro}\n\nKind regards,\n${company.name}`,
    attachments: [{ filename: `Payslip-${line.employeeNumber}-${run.month}.pdf`, content: pdf, contentType: 'application/pdf' }],
  });
  await prisma.payrollLine.update({ where: { id: line.id }, data: { emailedAt: new Date() } });
  await recordAudit(prisma, actorFrom(req), { action: 'payroll.payslip_emailed', entityType: 'payroll_run', entityId: run.id, summary: `Payslip for ${monthName(run.month)} emailed to ${line.fullName} (${line.email})` });
}

booksPayrollRouter.post('/payroll/runs/:id/lines/:lineId/email', idempotent, async (req, res) => {
  const { message } = parse(payslipEmailSchema, req.body ?? {});
  if (!emailConfigured()) throw new AppError('SERVICE_UNAVAILABLE', EMAIL_NOT_CONFIGURED);
  const { run, line } = await lineOf(parse(uuid, req.params.id), parse(uuid, req.params.lineId));
  if (run.status === 'draft') throw invalidState('Approve the run before sending payslips.');
  await emailPayslip(req, run, line, message);
  ok(res, { sent: 1 });
});

/** Email every payslip not sent yet. Reports who was skipped or failed. */
booksPayrollRouter.post('/payroll/runs/:id/email-all', idempotent, async (req, res) => {
  const { message } = parse(payslipEmailSchema, req.body ?? {});
  if (!emailConfigured()) throw new AppError('SERVICE_UNAVAILABLE', EMAIL_NOT_CONFIGURED);
  const run = await runDto(prisma, parse(uuid, req.params.id));
  if (run.status === 'draft') throw invalidState('Approve the run before sending payslips.');
  let sent = 0;
  const noEmail: string[] = [];
  const failed: string[] = [];
  for (const line of run.lines.filter((l) => !l.emailedAt)) {
    if (!line.email) {
      noEmail.push(line.fullName);
      continue;
    }
    try {
      await emailPayslip(req, run, line, message);
      sent += 1;
    } catch {
      failed.push(line.fullName);
    }
  }
  ok(res, { sent, noEmail, failed });
});

booksPayrollRouter.get('/payroll/runs/:id/register/pdf', async (req, res) => {
  const run = await runDto(prisma, parse(uuid, req.params.id));
  const cells = (name: string, t: Pick<PayrollTotalsDto, 'gross' | 'employeeSsnit' | 'paye' | 'loanRepayments' | 'deductions' | 'net' | 'employerSsnit'>) => [
    name,
    printAmount(t.gross),
    printAmount(t.employeeSsnit),
    printAmount(t.paye),
    printAmount(D(t.loanRepayments).plus(D(t.deductions)).toFixed(2)),
    printAmount(t.net),
    printAmount(t.employerSsnit),
  ];
  const rows: LedgerPrintable['rows'] = [];
  for (const b of run.byBranch) {
    rows.push({ cells: [b.branchName, '', '', '', '', '', ''], style: 'heading' });
    for (const l of run.lines.filter((x) => (x.branchName ?? 'No branch') === b.branchName)) {
      rows.push({
        cells: cells(`${l.employeeNumber} ${l.fullName}`, { ...l.calc, loanRepayments: l.calc.loanRepayments, deductions: l.calc.deductions }),
        style: 'line',
      });
    }
    rows.push({ cells: cells(`Total ${b.branchName}`, b), style: 'subtotal' });
  }
  rows.push({ cells: cells('Total', run.totals), style: 'total' });
  const printable: LedgerPrintable = {
    title: 'Payroll register',
    subtitle: `${monthName(run.month)} — ${run.number}`,
    meta: [
      ['Pay period', monthName(run.month)],
      ['Pay date', longDate(run.payDate)],
      ['Status', run.status === 'draft' ? 'Draft (not approved)' : run.status === 'paid' ? 'Paid' : 'Approved'],
    ],
    landscape: true,
    columns: [
      { label: 'Employee', align: 'left', weight: 3 },
      { label: 'Gross pay', align: 'right', weight: 1.2 },
      { label: 'SSNIT 5.5%', align: 'right', weight: 1.1 },
      { label: 'PAYE', align: 'right', weight: 1.1 },
      { label: 'Other deductions', align: 'right', weight: 1.2 },
      { label: 'Net pay', align: 'right', weight: 1.2 },
      { label: 'Employer SSNIT', align: 'right', weight: 1.2 },
    ],
    rows,
    notes: [
      `SSNIT Tier 1 ${printAmount(run.totals.tier1)}, Tier 2 ${printAmount(run.totals.tier2)}. Cost to the company ${printAmount(run.totals.employerCost)}.`,
      `Worked out with the payroll rates from ${longDate(run.rates.effectiveFrom)}.${run.entryNumber ? ` Posted as journal ${run.entryNumber}.` : ''}`,
    ],
  };
  sendPdf(res, await renderLedgerPdf(printable, await pdfCompany('Payroll register')), `Payroll-register-${run.month}.pdf`);
});

// ── Year end ────────────────────────────────────────────────────────────────

export async function payeAnnual(db: Db, year: number): Promise<PayeAnnualDto> {
  const lines = await db.payrollLine.findMany({
    where: { run: { status: { not: 'draft' }, month: { gte: dateFromIso(`${year}-01-01`), lte: dateFromIso(`${year}-12-01`) } } },
    include: { run: { select: { month: true } } },
  });
  const byEmployee = new Map<string, typeof lines>();
  for (const l of lines) byEmployee.set(l.employeeId, [...(byEmployee.get(l.employeeId) ?? []), l]);
  const rows = [...byEmployee.entries()]
    .map(([employeeId, ls]) => {
      const latest = ls.reduce((a, b) => (a.run.month > b.run.month ? a : b));
      const snap = latest.employee as unknown as EmployeeSnapshot;
      const months = ls
        .sort((a, b) => a.run.month.getTime() - b.run.month.getTime())
        .map((l) => ({ month: monthOf(l.run.month), gross: decimalString(l.gross), employeeSsnit: decimalString(l.employeeSsnit), chargeable: (l.calc as unknown as PayCalc).chargeable, paye: decimalString(l.paye) }));
      return {
        employeeId,
        number: snap.number,
        fullName: snap.fullName,
        ghanaCard: snap.ghanaCard,
        months,
        gross: decimalString(sum(months, (m) => m.gross)),
        employeeSsnit: decimalString(sum(months, (m) => m.employeeSsnit)),
        chargeable: decimalString(sum(months, (m) => m.chargeable)),
        paye: decimalString(sum(months, (m) => m.paye)),
      };
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
  const posted = await db.$queryRaw<{ amount: Prisma.Decimal | null }[]>`
    SELECT SUM(l."credit" - l."debit") AS amount
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    JOIN ledger_accounts a ON a."id" = l."accountId"
    WHERE e."status" = 'posted' AND a."systemKey" = 'paye_payable'
      AND e."sourceType" = 'payroll_run'
      AND e."date" BETWEEN ${`${year}-01-01`}::date AND ${`${year}-12-31`}::date`;
  // A reopened run's reversal has its own source; count it against the run it reverses.
  const reversed = await db.$queryRaw<{ amount: Prisma.Decimal | null }[]>`
    SELECT SUM(l."credit" - l."debit") AS amount
    FROM journal_lines l
    JOIN journal_entries e ON e."id" = l."entryId"
    JOIN journal_entries o ON o."id" = e."reversesId"
    JOIN ledger_accounts a ON a."id" = l."accountId"
    WHERE e."status" = 'posted' AND a."systemKey" = 'paye_payable' AND o."sourceType" = 'payroll_run'
      AND o."date" BETWEEN ${`${year}-01-01`}::date AND ${`${year}-12-31`}::date`;
  return {
    year,
    rows,
    gross: decimalString(sum(rows, (r) => r.gross)),
    employeeSsnit: decimalString(sum(rows, (r) => r.employeeSsnit)),
    chargeable: decimalString(sum(rows, (r) => r.chargeable)),
    paye: decimalString(sum(rows, (r) => r.paye)),
    postedPaye: decimalString(D(posted[0]?.amount).plus(D(reversed[0]?.amount))),
  };
}

booksPayrollRouter.get('/payroll/annual', async (req, res) => {
  const { year } = parse(z.object({ year: z.coerce.number().int().min(2000).max(2100) }), req.query);
  ok(res, await payeAnnual(prisma, year));
});

// ── Accounting home ─────────────────────────────────────────────────────────

export async function payrollAttention(db: Db) {
  const t = today();
  const thisMonth = t.slice(0, 7);
  const [y, m] = thisMonth.split('-').map(Number) as [number, number];
  const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const settings = await ledgerSettings(db as Tx);
  const started = settings && isoDateOnly(settings.booksStartDate).slice(0, 7) <= lastMonth;
  const [lastRun, activeLast, approved, employees] = await Promise.all([
    db.payrollRun.findUnique({ where: { month: monthStart(lastMonth) }, select: { status: true } }),
    db.employee.count({ where: activeIn(lastMonth) }),
    db.payrollRun.findMany({ where: { status: 'approved' }, select: { id: true, month: true } }),
    db.employee.findMany({ where: activeIn(thisMonth), select: { ghanaCard: true, ssnitNumber: true, ssnitExempt: true, payMethod: true, bankName: true, accountNumber: true } }),
  ]);
  const anyRun = await db.payrollRun.count();
  const payrollNotRun = started && anyRun && activeLast && (!lastRun || lastRun.status === 'draft') ? lastMonth : null;
  const week = new Date(`${t}T00:00:00Z`);
  week.setUTCDate(week.getUTCDate() + 7);
  const soon = isoDateOnly(week);
  const payrollOwed: { runId: string; month: string; label: string; outstanding: string; dueDate: string; overdue: boolean }[] = [];
  for (const r of approved) {
    for (const o of await owedFor(db, r.id)) {
      if (D(o.outstanding).gt(0) && o.dueDate <= soon) payrollOwed.push({ runId: r.id, month: monthOf(r.month), label: o.label, outstanding: o.outstanding, dueDate: o.dueDate, overdue: o.dueDate < t });
    }
  }
  // Salaries also typed as a journal in a month the payroll ran.
  const salariesTwice = await db.$queryRaw<{ month: string }[]>`
    SELECT DISTINCT to_char(e."date", 'YYYY-MM') AS month
    FROM journal_entries e
    JOIN journal_lines l ON l."entryId" = e."id"
    JOIN ledger_accounts a ON a."id" = l."accountId"
    JOIN payroll_runs r ON r."month" = date_trunc('month', e."date")::date AND r."status" <> 'draft'
    WHERE e."status" = 'posted' AND e."source" = 'manual' AND a."systemKey" = 'salaries_expense' AND l."debit" > 0
      AND NOT EXISTS (SELECT 1 FROM journal_entries x WHERE x."reversesId" = e."id")
    ORDER BY 1`;
  return {
    payrollNotRun,
    payrollOwed: payrollOwed.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    employeesMissingDetails: employees.filter((e) => employeeMissing(e).length > 0).length,
    salariesTwice: salariesTwice.map((r) => r.month),
  };
}

