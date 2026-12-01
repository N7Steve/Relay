import { describe, expect, it } from 'vitest';
import { type LoanDetail, type LoanPayment, loanPercent, monthsLabel, pointsDelta } from '../../core/loans';
import type { LoanListItem } from '../../core/phase3';
import { chartGeometry } from './loan-chart';
import { householdLoans, paymentCountdown } from './loan-household-card';
import { indexSeries } from './loan-rates';
import { instalmentSeries, scheduleYears } from './loan-schedule';
import { scenarioQuery } from './loan-simulator';

const payment = (number: number, date: string, amount: string, past: boolean, prepayment = '0.0'): LoanPayment => ({
  number,
  date,
  payment: amount,
  principal: '300.0',
  interest: (Number(amount) - 300).toFixed(2),
  prepayment,
  ending_balance: String(10_000 - number * 300),
  rate: '1.5',
  past,
});

describe('loan formatting', () => {
  it('quotes rates with two to three decimals and signed point changes', () => {
    expect(loanPercent('3.839')).toBe('3,839 %');
    expect(loanPercent('1.5')).toBe('1,50 %');
    expect(loanPercent(null)).toBe('—');
    expect(pointsDelta(2.339)).toBe('+2,339 p.p.');
    expect(pointsDelta(-0.5)).toBe('−0,5 p.p.');
  });

  it('spells terms in years and months', () => {
    expect(monthsLabel(360)).toBe('30 años');
    expect(monthsLabel(349)).toBe('29 años y 1 mes');
    expect(monthsLabel(8)).toBe('8 meses');
    expect(monthsLabel(0)).toBe('0 meses');
  });
});

describe('loan schedule', () => {
  const payments = [
    payment(1, '2025-12-12', '543.56', true),
    payment(2, '2026-01-12', '543.56', true, '1000.0'),
    payment(3, '2026-12-12', '543.56', false),
    payment(4, '2027-01-12', '731.0', false),
  ];

  it('groups instalments by year, keeping the balance at year end', () => {
    const years = scheduleYears(payments);
    expect(years.map((row) => row.year)).toEqual([2025, 2026, 2027]);
    expect(years[1]).toMatchObject({ count: 2, prepayment: 1000, endingBalance: 10_000 - 3 * 300, past: false });
    expect(years[0].past).toBe(true);
    expect(years[2].payment).toBeCloseTo(731);
  });

  it('draws paid instalments solid and projected ones dashed from the last paid one', () => {
    const [paid, projected, interest] = instalmentSeries(payments);
    expect(paid).toMatchObject({ label: 'Cuota pagada', step: true });
    expect(paid.points).toHaveLength(2);
    expect(projected.dashed).toBe(true);
    expect(projected.points.map((point) => point.date)).toEqual(['2026-01-12', '2026-12-12', '2027-01-12']);
    expect(interest.points).toHaveLength(4);
  });

  it('places every series on one time and value scale with today marked', () => {
    const geometry = chartGeometry(instalmentSeries(payments), '2026-06-01', true);
    expect(geometry.paths).toHaveLength(3);
    expect(geometry.min).toBe(0);
    expect(geometry.max).toBeGreaterThan(731);
    expect(geometry.todayX).toBeGreaterThan(0);
    expect(geometry.paths[0].startsWith('M0.0,')).toBe(true);
    expect(chartGeometry([]).paths).toEqual([]);
  });
});

describe('loan rates', () => {
  const revision = (effective_on: string, rate: string, status: string) =>
    ({ effective_on, rate, status, rate_kind: 'variable' }) as LoanDetail['rate']['revisions'][number];

  it('charts the index history, its flat forecast and the loan rate', () => {
    const loan = {
      as_of: '2026-11-30',
      terms: { maturity_date: '2055-12-12' },
      rate: {
        revisions: [revision('2025-12-12', '1.5', 'calculated'), revision('2026-12-12', '3.839', 'projected')],
        forecast: [
          revision('2026-12-12', '3.839', 'projected'),
          revision('2027-12-12', '3.9', 'projected'),
          revision('2040-12-12', '4.1', 'projected'),
        ],
        index: {
          key: 'euribor_12m',
          name: '12-month Euribor',
          latest: { month: '2026-10-01', value: '3.239', source: 'ecb' },
          history: [
            { month: '2026-09-01', value: '3.247', source: 'ecb' },
            { month: '2026-10-01', value: '3.239', source: 'ecb' },
          ],
        },
      },
    } as unknown as LoanDetail;

    const series = indexSeries(loan);
    expect(series.map((line) => line.label)).toEqual([
      'Euríbor 12 meses publicado',
      'Previsión (último valor constante)',
      'Tipo del préstamo',
      'Tipo previsto',
    ]);
    // Five years ahead at most: the forecast is flat, so further out only squashes the history.
    expect(series[1].points).toEqual([
      { date: '2026-10-01', value: 3.239 },
      { date: '2031-11-30', value: 3.239 },
    ]);
    // The recorded rate holds until the first projected revision, where the dashed line takes over.
    expect(series[2].points).toEqual([
      { date: '2025-12-12', value: 1.5 },
      { date: '2026-12-12', value: 1.5 },
    ]);
    expect(series[3].points).toEqual([
      { date: '2026-12-12', value: 1.5 },
      { date: '2026-12-12', value: 3.839 },
      { date: '2027-12-12', value: 3.9 },
      { date: '2031-11-30', value: 3.9 },
    ]);
  });
});

describe('loan simulator', () => {
  it('sends decimals as typed in Spain and drops a change of terms that was not chosen', () => {
    expect(
      scenarioQuery({ prepayment_amount: '10.000,50', prepayment_fee: '', index_shift: '-0,5', change_rate: '2,5', change_on: '2026-12-12' }),
    ).toEqual({ prepayment_amount: '10000.50', index_shift: '-0.5' });
    expect(scenarioQuery({ prepayment_amount: '10.000' }).prepayment_amount).toBe('10000');
    expect(scenarioQuery({ prepayment_amount: '300.5' }).prepayment_amount).toBe('300.5');
    expect(scenarioQuery({ change_kind: 'fixed', change_rate: '2,5', change_on: '2026-12-12' })).toEqual({
      change_kind: 'fixed',
      change_rate: '2.5',
      change_on: '2026-12-12',
    });
  });
});

describe('household mortgage card', () => {
  const item = (id: string, paying: string | null) => ({ account: { id }, summary: { paying_account_id: paying } }) as LoanListItem;

  it('shows the loans the household account is or pays', () => {
    const loans = [item('loan-1', 'household'), item('loan-2', 'personal'), item('household', null)];
    expect(householdLoans(loans, 'household').map((row) => row.account.id)).toEqual(['loan-1', 'household']);
  });

  it('counts the days to the next instalment', () => {
    const today = new Date(2026, 11, 1, 18, 30);
    expect(paymentCountdown('2026-12-01', today)).toBe('hoy');
    expect(paymentCountdown('2026-12-02', today)).toBe('mañana');
    expect(paymentCountdown('2026-12-15', today)).toBe('en 14 días');
    expect(paymentCountdown('2026-11-28', today)).toBe('hace 3 días');
  });
});

describe('rate composition', () => {
  it('reads in Spanish whatever locale the API answered in', async () => {
    const { rateComposition } = await import('../../core/loans');
    const base = { bonus_points: '1.2', reference_index: 'euribor_12m', reference_index_name: '12-month Euribor' };
    expect(
      rateComposition({ ...base, rate_kind: 'variable', index_value: '3.239', index_month: '2026-10-01', spread: '1.8' } as never),
    ).toBe('Euríbor 12 meses 3,239 % (oct 2026) + diferencial 1,80 % − bonificaciones 1,20 %');
    expect(rateComposition({ ...base, rate_kind: 'fixed', base_rate: '2.7' } as never)).toBe('Fijo 2,70 % − bonificaciones 1,20 %');
  });
});
