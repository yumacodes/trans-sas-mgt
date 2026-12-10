import type { BankDateFormat, BankLayout } from '@tsm/shared';

/**
 * Reading a bank's statement file in the browser: CSV or Excel, any column layout. The
 * Account Officer says once which column holds what; the layout is remembered per account.
 */

export type Cell = string | number | boolean | Date | null;

/** Split CSV text into rows, honouring quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const delimiter = detectDelimiter(text);
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

function detectDelimiter(text: string) {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const);
  return counts.sort((a, b) => b[1] - a[1])[0]![0];
}

/**
 * The heading row: the first row in the top ten with at least three non-empty cells and
 * no amounts in it (bank exports often start with the account name and period).
 */
export function findHeaderRow(rows: Cell[][]) {
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const cells = rows[i]!.map((c) => (c === null ? '' : String(c).trim()));
    const filled = cells.filter(Boolean);
    if (filled.length >= 3 && !filled.some((c) => /^-?[\d,]+\.\d{2}$/.test(c))) return i;
  }
  return 0;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** A statement date as YYYY-MM-DD, or null when it can't be read. */
export function parseDate(value: Cell, format: BankDateFormat): string | null {
  if (value === null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (typeof value === 'number') {
    // An Excel serial day number.
    if (value < 20000 || value > 80000) return null;
    return new Date(Math.round((value - 25569) * 86_400_000)).toISOString().slice(0, 10);
  }
  const text = String(value).trim().toLowerCase();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const parts = text.split(/[\s/.,-]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const monthName = parts.findIndex((p) => MONTHS.includes(p.slice(0, 3)));
  let d: number, m: number, y: number;
  if (monthName >= 0) {
    m = MONTHS.indexOf(parts[monthName]!.slice(0, 3)) + 1;
    const nums = parts.filter((_, i) => i !== monthName).map(Number);
    [d, y] = nums[0]! > 31 ? [nums[1]!, nums[0]!] : [nums[0]!, nums[1]!];
  } else {
    const [a, b, c] = parts.slice(0, 3).map(Number) as [number, number, number];
    if (format === 'ymd') [y, m, d] = [a, b, c];
    else if (format === 'mdy') [m, d, y] = [a, b, c];
    else [d, m, y] = [a, b, c];
  }
  if (y < 100) y += 2000;
  if (!y || !m || !d || m > 12 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** An amount from a statement cell: commas, currency signs and brackets understood. Null when empty. */
export function parseAmount(value: Cell): number | null {
  if (value === null || value === '') return null;
  if (typeof value === 'number') return value;
  let text = String(value).trim();
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (/-$/.test(text) || /^-/.test(text)) negative = !negative;
  if (/\bDR$/i.test(text)) negative = true;
  const digits = text.replace(/[^\d.]/g, '');
  if (!digits || Number.isNaN(Number(digits))) return null;
  const n = Number(digits);
  return negative ? -n : n;
}

export interface StatementRow {
  date: string;
  description: string;
  reference: string | null;
  amount: string;
  balance: string | null;
}

/** Turn the file's rows into statement lines with the layout. Rows that can't be read are counted, not guessed. */
export function applyLayout(headers: string[], body: Cell[][], layout: BankLayout) {
  const col = (name: string | null | undefined) => (name ? headers.indexOf(name) : -1);
  const at = (row: Cell[], name: string | null | undefined) => {
    const i = col(name);
    return i >= 0 ? (row[i] ?? null) : null;
  };
  const rows: StatementRow[] = [];
  let skipped = 0;
  for (const r of body) {
    const date = parseDate(at(r, layout.date), layout.dateFormat);
    let amount: number | null;
    if (layout.amountMode === 'split') {
      const inn = parseAmount(at(r, layout.moneyIn));
      const out = parseAmount(at(r, layout.moneyOut));
      amount = inn === null && out === null ? null : (inn ?? 0) - Math.abs(out ?? 0);
    } else {
      const v = parseAmount(at(r, layout.amount));
      amount = v === null ? null : layout.invert ? -v : v;
    }
    if (!date || amount === null || amount === 0) {
      // Opening/closing balance lines and blank rows have no date or no movement.
      if (r.some((c) => c !== null && String(c).trim() !== '')) skipped++;
      continue;
    }
    const balance = parseAmount(at(r, layout.balance));
    const text = (v: Cell) => (v === null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());
    rows.push({
      date,
      description: text(at(r, layout.description)).slice(0, 500),
      reference: text(at(r, layout.reference)).slice(0, 200) || null,
      amount: amount.toFixed(2),
      balance: balance === null ? null : balance.toFixed(2),
    });
  }
  return { rows, skipped };
}

/** A starting layout from the column names, for a file never seen before. */
export function guessLayout(headers: string[]): BankLayout {
  const find = (...words: string[]) => headers.find((h) => words.some((w) => h.toLowerCase().includes(w))) ?? null;
  const moneyIn = find('credit', 'deposit', 'money in', 'paid in', 'receipt');
  const moneyOut = find('debit', 'withdrawal', 'money out', 'paid out', 'payment');
  return {
    date: find('value date', 'date', 'posted') ?? headers[0] ?? '',
    description: find('description', 'narration', 'details', 'particulars', 'remarks') ?? headers[1] ?? '',
    reference: find('reference', 'ref', 'cheque', 'chq', 'transaction id'),
    amountMode: moneyIn && moneyOut ? 'split' : 'single',
    amount: find('amount', 'value'),
    moneyIn,
    moneyOut,
    balance: find('balance'),
    dateFormat: 'dmy',
    invert: false,
  };
}
