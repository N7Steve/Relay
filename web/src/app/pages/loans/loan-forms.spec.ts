import { describe, expect, it } from 'vitest';
import { type LoanDetail, amountInput, decimalField, decimalInput } from '../../core/loans';
import { clipSeries, payoffSeries } from './loan-balance-chart';
import { latestIndexValues } from './loan-rate-forms';
import { rateChangeRows } from './loan-rates';
import { termsPayload } from './loan-terms-form';

describe('loan form values', () => {
  it('reads decimals typed the Spanish way and keeps the sign', () => {
    expect(decimalInput('3,239')).toBe('3.239');
    expect(decimalInput('1.234,56')).toBe('1234.56');
    expect(decimalInput('157,500.00')).toBe('157500.00');
    expect(decimalInput('-0,5')).toBe('-0.5');
    expect(decimalInput('−0,25 %')).toBe('-0.25');
    expect(decimalInput(' ')).toBe('');
    expect(decimalInput(null)).toBe('');
    expect(amountInput('10.000')).toBe('10000');
    expect(amountInput('157.500,00')).toBe('157500.00');
    expect(amountInput('1.234.567')).toBe('1234567');
    expect(amountInput('10.5')).toBe('10.5');
    expect(amountInput('176,13')).toBe('176.13');
    expect(decimalField('3.239')).toBe('3,239');
    expect(decimalField(null)).toBe('');
  });

  const form = {
    name: ' Hipoteca ',
    subtype: 'mortgage',
    initialBalance: '157.500,00',
    interestRate: '1,5',
    rateType: 'variable',
    termMonths: 360,
    startDate: '2025-12-12',
    downPayment: '',
    accrual: 'daily' as const,
    tracking: true,
    insuranceRate: '',
    insuranceType: '',
    changes: [
      { effective_date: '2026-12-12', rate: '3,9' },
      { effective_date: '', rate: '' },
    ],
  };

  it('sends the terms with blanks kept (they clear the field) and only filled rate changes', () => {
    const payload = termsPayload(form);
    expect(payload).toMatchObject({
      name: 'Hipoteca',
      initial_balance: '157500.00',
      interest_rate: '1.5',
      term_months: '360',
      down_payment: '',
      interest_accrual: 'daily',
      interest_tracking: true,
    });
    expect(payload.rate_changes).toEqual([{ effective_date: '2026-12-12', rate: '3.9' }]);
  });

  it('leaves the stored rate changes of a fixed loan alone', () => {
    expect(termsPayload({ ...form, rateType: 'fixed' }).rate_changes).toBeUndefined();
  });
});

describe('loan balance chart', () => {
  const points = [
    { date: '2025-12-12', balance: 157_500 },
    { date: '2026-12-12', balance: 153_000 },
    { date: '2027-12-12', balance: 148_000 },
  ];

  it('keeps the points inside the window and carries the line to its edges', () => {
    const clipped = clipSeries(points, '2026-06-12', '2027-06-12');
    expect(clipped.map((point) => point.date)).toEqual(['2026-06-12', '2026-12-12', '2027-06-12']);
    expect(clipped[0].value).toBeGreaterThan(153_000);
    expect(clipped[0].value).toBeLessThan(157_500);
    expect(clipSeries(points, '2025-12-12', '2027-12-12')).toHaveLength(3);
    expect(clipSeries(points, '2028-01-01', '2028-06-01')).toEqual([]);
  });

  it('draws only the lines with something inside the window', () => {
    const series = payoffSeries({
      today: '2026-11-30',
      currency: 'EUR',
      domain_start: '2025-12-12',
      domain_end: '2027-12-12',
      actual: [
        { date: '2025-12-12', balance: 157_500 },
        { date: '2026-11-30', balance: 153_700 },
      ],
      scheduled: points,
      projected: [{ date: '2026-11-30', balance: 153_700 }],
      visible: ['actual', 'scheduled'],
      scheduled_payoff_date: '2055-12-12',
      projected_payoff_date: '2055-12-12',
      months_saved: null,
      interest_saved: null,
      balloon: null,
    });
    expect(series.map((line) => line.label)).toEqual(['Deuda real', 'Según contrato']);
    expect(series[1].dashed).toBe(true);
  });
});

describe('loan rates without periods', () => {
  const loan = {
    as_of: '2026-11-30',
    terms: {
      interest_rate: '4.5',
      rate_changes: [
        { effective_date: '2025-07-15', rate: '4.25' },
        { effective_date: '2026-07-15', rate: '4.75' },
        { effective_date: '2027-07-15', rate: '5.0' },
      ],
    },
    rate: {
      index: {
        history: [
          { month: '2026-08-01', value: '2.1', source: 'ecb' },
          { month: '2026-09-01', value: '2.2', source: 'ecb' },
          { month: '2026-10-01', value: '2.207', source: 'manual' },
        ],
      },
    },
  } as unknown as LoanDetail;

  it('lists each recorded change with its move and the one in force', () => {
    const rows = rateChangeRows(loan);
    expect(rows.map((row) => row.delta)).toEqual([-0.25, 0.5, 0.25]);
    expect(rows.map((row) => row.current)).toEqual([false, true, false]);
  });

  it('lists the latest index values first', () => {
    expect(latestIndexValues(loan, 2).map((row) => row.month)).toEqual(['2026-10-01', '2026-09-01']);
  });
});
