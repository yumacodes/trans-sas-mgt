import { Prisma } from '@prisma/client';

/**
 * Depreciation arithmetic, kept free of the database so it can be tested on its own.
 *
 * An asset depreciates from the month after it was bought. One brought in with the opening
 * balances starts from the books start month, with what was charged before then and the
 * rest of its life. Each month's charge is the depreciation due to date less what has
 * already been charged, so a month that was missed (an asset registered late) is caught up
 * in the next run, and rounding never adds up to a pesewa too much.
 */

type Amount = Prisma.Decimal.Value | null | undefined;
const D = (v: Amount) => new Prisma.Decimal(v ?? 0);
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** Months since year 0, so month arithmetic is subtraction. */
export const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
export const monthFromIndex = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
/** YYYY-MM to the first and last day of the month. */
export const monthStartDate = (month: string) => new Date(`${month}-01T00:00:00Z`);
export const monthEndDate = (month: string) => {
  const d = monthStartDate(month);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
};

export interface DepreciableAsset {
  purchaseDate: string;
  cost: Amount;
  residualValue: Amount;
  lifeMonths: number;
  method: 'straight_line' | 'reducing_balance' | string;
  ratePercent: Amount;
  openingAccumulated: Amount;
}

/** Where the asset's own schedule starts: the last month already accounted for, and with how much. */
export function baseline(asset: DepreciableAsset, booksStart: string) {
  const bought = monthIndex(asset.purchaseDate);
  const start = monthIndex(booksStart);
  if (asset.purchaseDate < booksStart) {
    // Charged before the books started: openingAccumulated, over the months it was held.
    const base = Math.max(bought, start - 1);
    const elapsed = base - bought;
    return { month: base, accumulated: D(asset.openingAccumulated), remainingLife: Math.max(1, asset.lifeMonths - elapsed) };
  }
  return { month: bought, accumulated: D(asset.openingAccumulated), remainingLife: asset.lifeMonths };
}

/** Depreciation due from purchase to the end of a month (YYYY-MM), opening amount included. */
export function accumulatedTo(asset: DepreciableAsset, month: string, booksStart: string) {
  const b = baseline(asset, booksStart);
  const depreciable = D(asset.cost).minus(D(asset.residualValue));
  const k = monthIndex(month) - b.month;
  if (k <= 0) return b.accumulated;
  let due: Prisma.Decimal;
  if (asset.method === 'reducing_balance') {
    const monthly = D(asset.ratePercent).div(1200);
    const value = D(asset.cost).minus(b.accumulated).mul(new Prisma.Decimal(1).minus(monthly).pow(k));
    due = D(asset.cost).minus(value);
  } else if (k >= b.remainingLife) {
    due = depreciable;
  } else {
    due = b.accumulated.plus(depreciable.minus(b.accumulated).mul(k).div(b.remainingLife));
  }
  return money(Prisma.Decimal.min(due, depreciable));
}

/** This month's charge: due to the end of the month less what is already charged (never below zero). */
export function chargeFor(asset: DepreciableAsset, month: string, booksStart: string, chargedSoFar: Amount) {
  const due = accumulatedTo(asset, month, booksStart);
  const already = D(asset.openingAccumulated).plus(D(chargedSoFar));
  const charge = due.minus(already);
  return charge.gt(0) ? money(charge) : new Prisma.Decimal(0);
}
