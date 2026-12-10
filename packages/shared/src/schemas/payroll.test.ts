import { describe, expect, it } from 'vitest';
import { calculatePay, payrollDueDate, payrollRatesSchema, type PayInput } from './payroll';

const rates = payrollRatesSchema.parse({
  payeBands: [
    { width: '588', rate: '0' },
    { width: '80', rate: '5' },
    { width: '100', rate: '10' },
    { width: '2900', rate: '17.5' },
    { width: '16000', rate: '25' },
    { width: '30332', rate: '30' },
    { width: null, rate: '35' },
  ],
  ssnitEmployeeRate: '5.5',
  ssnitEmployerRate: '13',
  tier2Rate: '5',
  ssnitFloor: '587.79',
  ssnitCeiling: '69000',
  ssnitOnAllowances: false,
  bonusCapPercent: '15',
  bonusRate: '5',
  overtimeThresholdPercent: '50',
  overtimeLowRate: '5',
  overtimeHighRate: '10',
  nonResidentRate: '25',
});

const base: PayInput = {
  basicSalary: '0',
  unpaidDays: '0',
  workingDays: 22,
  allowances: [],
  items: [],
  resident: true,
  ssnitExempt: false,
  juniorStaff: false,
  bonusFlatThisYear: '0',
};
const pay = (over: Partial<PayInput>) => calculatePay({ ...base, ...over }, rates);

describe('calculatePay', () => {
  it('works out SSNIT and PAYE through the bands', () => {
    const c = pay({ basicSalary: '5000', allowances: [{ name: 'Transport', amount: '500', taxable: true }] });
    expect(c.employeeSsnit).toBe('275.00');
    expect(c.employerSsnit).toBe('650.00');
    expect(c.tier2).toBe('250.00');
    expect(c.tier1).toBe('675.00');
    expect(c.chargeable).toBe('5225.00');
    // 0 + 4 + 10 + 507.50 + 389.25
    expect(c.paye).toBe('910.75');
    expect(c.gross).toBe('5500.00');
    expect(c.net).toBe('4314.25');
  });

  it('leaves pay inside the first band untaxed', () => {
    const c = pay({ basicSalary: '600' });
    expect(c.employeeSsnit).toBe('33.00');
    expect(c.paye).toBe('0.00');
    expect(c.net).toBe('567.00');
  });

  it('raises SSNIT to the minimum and stops it at the maximum', () => {
    const low = pay({ basicSalary: '500' });
    expect(low.ssnitBase).toBe('587.79');
    expect(low.employeeSsnit).toBe('32.33');
    expect(low.employerSsnit).toBe('76.41');
    expect(low.tier2).toBe('29.39');
    expect(low.tier1).toBe('79.35');

    const high = pay({ basicSalary: '80000' });
    expect(high.ssnitBase).toBe('69000.00');
    expect(high.employeeSsnit).toBe('3795.00');
    expect(high.tier1).toBe('9315.00');
    expect(high.chargeable).toBe('76205.00');
    expect(high.paye).toBe('22792.85');
  });

  it('taxes a bonus at 5% up to 15% of annual basic and the rest through the bands', () => {
    const c = pay({ basicSalary: '4000', items: [{ kind: 'bonus', amount: '10000', taxable: true }] });
    expect(c.bonusFlat).toBe('7200.00');
    expect(c.bonusFlatTax).toBe('360.00');
    expect(c.bonusExcess).toBe('2800.00');
    expect(c.chargeable).toBe('6580.00');
    expect(c.paye).toBe('1609.50');
    expect(c.net).toBe('12170.50');

    const later = pay({ basicSalary: '4000', bonusFlatThisYear: '7000', items: [{ kind: 'bonus', amount: '10000', taxable: true }] });
    expect(later.bonusFlat).toBe('200.00');
    expect(later.paye).toBe('3009.50');
  });

  it('taxes junior staff overtime at 5% then 10% outside the bands', () => {
    const c = pay({ basicSalary: '2000', juniorStaff: true, items: [{ kind: 'overtime', amount: '1500', taxable: true }] });
    expect(c.overtimeTax).toBe('100.00');
    expect(c.chargeable).toBe('1890.00');
    expect(c.paye).toBe('310.35');
  });

  it('charges non-residents the flat rate', () => {
    const c = pay({ basicSalary: '10000', resident: false });
    expect(c.paye).toBe('2500.00');
    expect(c.employeeSsnit).toBe('550.00');
  });

  it('takes unpaid leave, loans and deductions off pay', () => {
    const c = pay({
      basicSalary: '2200',
      unpaidDays: '2',
      items: [
        { kind: 'loan', amount: '100', taxable: false },
        { kind: 'deduction', amount: '50', taxable: false },
        { kind: 'earning', amount: '80', taxable: false },
      ],
    });
    expect(c.unpaidDeduction).toBe('200.00');
    expect(c.basicEarned).toBe('2000.00');
    expect(c.employeeSsnit).toBe('110.00');
    expect(c.gross).toBe('2080.00');
    expect(c.chargeable).toBe('1890.00');
    expect(Number(c.net)).toBeCloseTo(2080 - 110 - Number(c.paye) - 150, 2);
  });

  it('charges no SSNIT on an exempt employee', () => {
    const c = pay({ basicSalary: '3000', ssnitExempt: true });
    expect(c.employeeSsnit).toBe('0.00');
    expect(c.tier1).toBe('0.00');
    expect(c.chargeable).toBe('3000.00');
  });
});

describe('payroll rates', () => {
  it('needs the top band open-ended and only the top one', () => {
    const bad = payrollRatesSchema.safeParse({ ...rates, payeBands: [{ width: '100', rate: '0' }] });
    expect(bad.success).toBe(false);
  });

  it('dates PAYE for the 15th and SSNIT for the 14th of the next month', () => {
    expect(payrollDueDate('paye', '2026-12', '2026-12-28')).toBe('2027-01-15');
    expect(payrollDueDate('tier1', '2026-11', '2026-11-28')).toBe('2026-12-14');
    expect(payrollDueDate('net', '2026-11', '2026-11-28')).toBe('2026-11-28');
  });
});
