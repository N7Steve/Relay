import { forecastPaths } from '../shared/agenda-forecast-chart';
import {
  type Forecast,
  type Schedule,
  annualTotals,
  calendarDays,
  endingBalances,
  groupByType,
  isLoanManaged,
  isWritable,
  monthFlow,
  monthlyProvision,
  occurrencesPerYear,
  planningBreakdown,
} from './agenda';
import type { AgendaOccurrence } from './planning';

function schedule(overrides: Partial<Schedule>): Schedule {
  return {
    id: 'id',
    title: 'Pago',
    account_id: 'a',
    target_account_id: null,
    category_id: 'c1',
    merchant_id: null,
    frequency: 'monthly',
    frequency_day: 1,
    payment_type: 'expense',
    start_date: '2026-01-01',
    end_date: null,
    next_run_date: '2026-12-01',
    amount: '10.0',
    currency: 'EUR',
    status: 'active',
    auto_confirm: false,
    amount_estimated: false,
    shared_expense: false,
    tag_ids: [],
    ...overrides,
  };
}

describe('agenda planning', () => {
  it('annualises recurring active expenses per category, like classic', () => {
    const rows = planningBreakdown([
      schedule({ amount: '10.0' }),
      schedule({ amount: '120.0', frequency: 'yearly', amount_estimated: true }),
      schedule({ amount: '50.0', frequency: 'quarterly', category_id: null }),
      schedule({ amount: '99.0', payment_type: 'income' }),
      schedule({ amount: '99.0', status: 'paused' }),
      schedule({ amount: '99.0', frequency: 'once' }),
    ]);
    expect(rows).toEqual([
      { categoryId: 'c1', currency: 'EUR', monthly: 20, annual: 240, estimated: true },
      { categoryId: null, currency: 'EUR', monthly: 200 / 12, annual: 200, estimated: false },
    ]);
    expect(annualTotals(rows)).toEqual([{ currency: 'EUR', amount: 440 }]);
    expect(occurrencesPerYear('biweekly')).toBe(26);
  });

  it('builds Monday-first calendar weeks around the month', () => {
    const days = calendarDays(new Date(2026, 10, 1));
    expect(days[0]).toEqual({ date: '2026-10-26', day: 26, inMonth: false });
    expect(days.at(-1)).toEqual({ date: '2026-12-06', day: 6, inMonth: false });
    expect(days.length % 7).toBe(0);
    expect(days.filter((day) => day.inMonth).length).toBe(30);
  });

  it('draws the forecast band between pessimistic and optimistic', () => {
    const point = (date: string, low: number, normal: number, high: number) => ({
      date,
      label: date,
      pessimistic: { amount: low },
      normal: { amount: normal },
      optimistic: { amount: high },
    });
    const paths = forecastPaths([point('2026-12-01', 100, 100, 100), point('2026-12-02', 50, 100, 150)]);
    expect(paths.x).toEqual([0, 800]);
    expect(paths.band.startsWith('M0.0,')).toBe(true);
    expect(paths.band.endsWith('Z')).toBe(true);
    expect(paths.y[0]).toBeCloseTo(paths.y[1]);
  });

  it('totals the month per movement type without skipped occurrences', () => {
    const occurrence = (id: string, status: AgendaOccurrence['status'], amount: string, currency = 'EUR'): AgendaOccurrence => ({
      scheduled_payment_id: id,
      scheduled_date: '2026-11-05',
      occurrence_id: null,
      status,
      amount,
      currency,
    });
    const types: Record<string, Schedule['payment_type']> = {
      rent: 'expense', pay: 'income', save: 'transfer', household: 'household_contribution',
    };
    const flow = monthFlow(
      [
        occurrence('rent', 'confirmed', '800.0'),
        occurrence('rent', 'scheduled', '50.5'),
        occurrence('rent', 'skipped', '999.0'),
        occurrence('pay', 'pending', '2000.0'),
        occurrence('save', 'scheduled', '100.0', 'USD'),
        occurrence('household', 'confirmed', '450.53'),
        occurrence('household', 'pending', '49.47'),
        occurrence('gone', 'scheduled', '1.0'),
      ],
      (item) => types[item.scheduled_payment_id],
    );
    expect(flow).toEqual([
      { type: 'income', currency: 'EUR', total: 2000, done: 0, count: 1, open: 1 },
      { type: 'expense', currency: 'EUR', total: 850.5, done: 800, count: 2, open: 1 },
      { type: 'transfer', currency: 'USD', total: 100, done: 0, count: 1, open: 1 },
      { type: 'household_contribution', currency: 'EUR', total: 500, done: 450.53, count: 2, open: 1 },
    ]);
  });

  it('groups household contributions separately from ordinary transfers and skips empty types', () => {
    const rows = [
      { key: 'a', type: 'expense' as const },
      { key: 'b', type: 'transfer' as const },
      { key: 'c', type: 'income' as const },
      { key: 'd', type: 'expense' as const },
      { key: 'e', type: 'household_contribution' as const },
    ];
    expect(groupByType(rows)).toEqual([
      { type: 'income', rows: [rows[2]] },
      { type: 'expense', rows: [rows[0], rows[3]] },
      { type: 'transfer', rows: [rows[1]] },
      { type: 'household_contribution', rows: [rows[4]] },
    ]);
    expect(groupByType(rows.filter((row) => row.type === 'expense')).map((group) => group.type)).toEqual(['expense']);
    expect(groupByType([])).toEqual([]);
  });

  it('spreads quarterly and yearly expenses into a monthly provision', () => {
    expect(monthlyProvision(schedule({ frequency: 'quarterly', amount: '90.0' }))).toBe(30);
    expect(monthlyProvision(schedule({ frequency: 'yearly', amount: '120.0' }))).toBe(10);
    expect(monthlyProvision(schedule({ frequency: 'monthly' }))).toBeNull();
    expect(monthlyProvision(schedule({ frequency: 'yearly', payment_type: 'income' }))).toBeNull();
  });

  it('treats loan-owned and read-only series conservatively', () => {
    expect(isLoanManaged(schedule({ loan_managed: true }))).toBe(true);
    expect(isLoanManaged(schedule({}))).toBe(false);
    expect(isWritable(schedule({}))).toBe(true);
    expect(isWritable(schedule({ writable: false }))).toBe(false);
  });

  it('reads scenario endings from the server or the last chart point', () => {
    const base: Forecast = {
      start_date: '2026-11-30',
      end_date: '2027-11-30',
      current_balance: { amount: '1000.0', currency: 'EUR' },
      projected_monthly_savings: { amount: '10.0', currency: 'EUR' },
      history_months: 12,
      scheduled_event_count: 3,
      chart: {
        points: [{ date: '2027-11-30', label: '', pessimistic: { amount: 900 }, normal: { amount: 1100 }, optimistic: { amount: 1300 } }],
      },
    };
    expect(endingBalances(base)).toEqual({ pessimistic: 900, normal: 1100, optimistic: 1300 });
    const money = (amount: string) => ({ amount, currency: 'EUR' });
    expect(
      endingBalances({ ...base, ending_balances: { pessimistic: money('1.5'), normal: money('2'), optimistic: money('3') } }),
    ).toEqual({ pessimistic: 1.5, normal: 2, optimistic: 3 });
    expect(endingBalances({ ...base, chart: { points: [] } })).toBeNull();
  });
});
