import { describe, expect, it } from 'vitest';
import { applyLayout, findHeaderRow, guessLayout, parseAmount, parseCsv, parseDate } from './bankImport';

describe('reading a bank statement file', () => {
  it('splits CSV with quotes, commas inside quotes and semicolons', () => {
    expect(parseCsv('Date,Details,Amount\r\n01/03/2026,"Rent, March",-500\n')).toEqual([
      ['Date', 'Details', 'Amount'],
      ['01/03/2026', 'Rent, March', '-500'],
    ]);
    expect(parseCsv('a;b;c\n1;2;3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('reads dates in the format chosen, and month names in any', () => {
    expect(parseDate('05/03/2026', 'dmy')).toBe('2026-03-05');
    expect(parseDate('03/05/2026', 'mdy')).toBe('2026-03-05');
    expect(parseDate('2026-03-05', 'dmy')).toBe('2026-03-05');
    expect(parseDate('5-Mar-26', 'mdy')).toBe('2026-03-05');
    expect(parseDate('31/02/2026', 'dmy')).toBeNull();
    expect(parseDate(46086, 'dmy')).toBe('2026-03-05');
  });

  it('reads amounts with commas, brackets and DR', () => {
    expect(parseAmount('1,250.50')).toBe(1250.5);
    expect(parseAmount('(80.00)')).toBe(-80);
    expect(parseAmount('GHS 12.00 DR')).toBe(-12);
    expect(parseAmount('-3')).toBe(-3);
    expect(parseAmount('')).toBeNull();
  });

  it('finds the heading row under the bank’s title lines', () => {
    expect(findHeaderRow([['Ecobank statement'], ['Account 123', null, null], ['Date', 'Narration', 'Debit', 'Credit', 'Balance'], ['01/03/2026', 'x', '10.00', null, '90.00']])).toBe(2);
  });

  it('turns money in and money out columns into signed lines, skipping balance rows', () => {
    const headers = ['Date', 'Narration', 'Debit', 'Credit', 'Balance'];
    const layout = guessLayout(headers);
    expect(layout.amountMode).toBe('split');
    const { rows, skipped } = applyLayout(
      headers,
      [
        [null, 'Opening balance', null, null, '100.00'],
        ['01/03/2026', 'Bank charge', '10.00', null, '90.00'],
        ['02/03/2026', 'Deposit', null, '1,000.00', '1,090.00'],
      ],
      layout,
    );
    expect(skipped).toBe(1);
    expect(rows.map((r) => [r.date, r.amount, r.balance])).toEqual([
      ['2026-03-01', '-10.00', '90.00'],
      ['2026-03-02', '1000.00', '1090.00'],
    ]);
  });
});
