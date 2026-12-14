import type { AppOrderStage, AppPaymentMethod } from '@tsm/shared';

export function money(value: string | number, currency = 'GHS') {
  const n = Number(value);
  const formatted = new Intl.NumberFormat('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(n) ? n : 0);
  return `${currency === 'GHS' ? 'GH₵' : currency + ' '}${formatted}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function shortDate(iso: string) {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
export function dateTime(iso: string) {
  const d = new Date(iso);
  return `${shortDate(iso)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const STAGE_LABELS: Record<AppOrderStage, string> = {
  received: 'Received',
  confirmed: 'Confirmed',
  processing: 'Being prepared',
  paid: 'Paid',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export const PAYMENT_METHODS: { value: AppPaymentMethod; label: string; hint: string }[] = [
  { value: 'momo', label: 'Mobile Money', hint: 'MTN, Telecel or AirtelTigo, once we confirm the order' },
  { value: 'bank_transfer', label: 'Bank transfer', hint: 'Bank details are on the proforma invoice' },
  { value: 'cash_on_delivery', label: 'Pay on delivery', hint: 'Cash or MoMo when the items arrive' },
  { value: 'cheque', label: 'Cheque', hint: 'For organisations paying by cheque' },
];

/** Adds the levies and VAT the company charges, as an estimate before staff confirm. */
export function withTax(subtotal: number, taxRate: string | undefined) {
  const rate = Number(taxRate ?? 0) / 100;
  const tax = Math.round(subtotal * rate * 100) / 100;
  return { tax, total: subtotal + tax };
}
