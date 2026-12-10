import { Prisma } from '@prisma/client';
import type { Db } from '../lib/prisma';
import { isoDateOnly } from '../lib/serialize';
import { isPrepayment } from './ledger-posting';

/**
 * Prepaid expenses (rent, insurance and the like paid for several months ahead) are posted
 * to Prepaid expenses when approved, then charged to their expense account month by month
 * by the month-end run. Each month gets an equal share of the cedi amount posted; the last
 * month takes the pesewas left over.
 */

const monthOf = (d: Date) => isoDateOnly(d).slice(0, 7);

/** The months a period covers, as YYYY-MM, in order. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Each month's share of a total, in cedis with two decimals. */
export function spread(total: Prisma.Decimal.Value, months: string[]): { month: string; amount: string }[] {
  if (!months.length) return [];
  const cents = new Prisma.Decimal(total).mul(100).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber();
  const per = Math.floor(cents / months.length);
  return months.map((month, i) => {
    const c = i === months.length - 1 ? cents - per * (months.length - 1) : per;
    return { month, amount: (c / 100).toFixed(2) };
  });
}

export interface ReleaseDue {
  expenseId: string;
  number: string;
  category: string;
  accountId: string;
  accountLabel: string;
  branchId: string | null;
  months: { month: string; amount: string }[];
  amount: string;
}

/** Approved prepaid records and the cedi amount their entry put into Prepaid expenses. */
async function prepaidRecords(db: Db) {
  const rows = await db.expense.findMany({
    where: { status: 'approved', periodFrom: { not: null }, periodTo: { not: null }, expenseCategory: { prepaid: true } },
    include: { expenseCategory: { include: { account: { select: { id: true, code: true, name: true } } } }, releases: true },
    orderBy: { number: 'asc' },
  });
  const records = rows.filter((e) => e.kind !== 'tender_in' && isPrepayment(e, true));
  if (!records.length) return [];
  const prepaid = await db.ledgerAccount.findFirst({ where: { systemKey: 'prepaid_expenses' }, select: { id: true } });
  const entries = await db.journalEntry.findMany({
    where: { source: 'expense', sourceType: 'expense', sourceId: { in: records.map((r) => r.id) }, status: 'posted' },
    include: { lines: { where: { accountId: prepaid?.id ?? '' }, select: { debit: true } } },
  });
  const posted = new Map(entries.map((e) => [e.sourceId!, e.lines.reduce((s, l) => s.plus(l.debit), new Prisma.Decimal(0))]));
  // A record whose entry is held (no exchange rate yet) waits until it is posted.
  return records.filter((r) => posted.get(r.id)?.gt(0)).map((r) => ({ record: r, total: posted.get(r.id)! }));
}

/** What the run for `month` charges: every month up to it not yet charged, so a late record catches up. */
export async function releasesDue(db: Db, month: string): Promise<ReleaseDue[]> {
  const out: ReleaseDue[] = [];
  for (const { record, total } of await prepaidRecords(db)) {
    const done = new Set(record.releases.map((r) => monthOf(r.month)));
    const schedule = spread(total, monthsBetween(monthOf(record.periodFrom!), monthOf(record.periodTo!)));
    const months = schedule.filter((s) => s.month <= month && !done.has(s.month));
    if (!months.length) continue;
    const category = record.expenseCategory!;
    out.push({
      expenseId: record.id,
      number: record.number,
      category: record.category,
      accountId: category.accountId,
      accountLabel: `${category.account.code} ${category.account.name}`,
      branchId: record.branchId,
      months,
      amount: months.reduce((s, m) => s.plus(m.amount), new Prisma.Decimal(0)).toFixed(2),
    });
  }
  return out;
}

/** The first month any prepaid record has something to charge, or null. */
export async function firstPrepaidMonth(db: Db): Promise<string | null> {
  const first = await db.expense.findFirst({
    where: { status: 'approved', periodFrom: { not: null }, expenseCategory: { prepaid: true }, releases: { none: {} } },
    orderBy: { periodFrom: 'asc' },
    select: { periodFrom: true },
  });
  return first?.periodFrom ? monthOf(first.periodFrom) : null;
}

/** Each prepaid record with what has been charged and what is left. */
export async function prepaidSchedule(db: Db) {
  return (await prepaidRecords(db)).map(({ record, total }) => {
    const charged = record.releases.reduce((s, r) => s.plus(r.amount), new Prisma.Decimal(0));
    return {
      expenseId: record.id,
      number: record.number,
      category: record.category,
      periodFrom: isoDateOnly(record.periodFrom!),
      periodTo: isoDateOnly(record.periodTo!),
      total: total.toFixed(2),
      charged: charged.toFixed(2),
      remaining: total.minus(charged).toFixed(2),
    };
  });
}
