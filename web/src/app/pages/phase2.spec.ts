import { isOpen, monthEnd, monthStart, toCents } from '../core/planning';
import { usage } from './budgets';
import { monthBars } from './reports';

describe('planning helpers', () => {
  it('treats scheduled and pending occurrences as open', () => {
    expect(isOpen('scheduled')).toBe(true);
    expect(isOpen('pending')).toBe(true);
    expect(isOpen('confirmed')).toBe(false);
    expect(isOpen('skipped')).toBe(false);
  });

  it('moves between months and finds their last day', () => {
    const november = monthStart(new Date(2026, 10, 30));
    expect(monthStart(november, -11)).toEqual(new Date(2025, 11, 1));
    expect(monthEnd(new Date(2024, 1, 1)).getDate()).toBe(29);
  });

  it('converts API decimals to minor units', () => {
    expect(toCents('12.345')).toBe(1235);
    expect(toCents(null)).toBe(0);
    expect(toCents('-5.5')).toBe(-550);
  });
});

describe('usage', () => {
  it('clamps progress and flags overspending', () => {
    expect(usage(50, 200)).toEqual({ percent: 25, over: false });
    expect(usage(250, 200)).toEqual({ percent: 100, over: true });
    expect(usage(10, 0)).toEqual({ percent: 100, over: true });
    expect(usage(0, 0)).toEqual({ percent: 0, over: false });
  });
});

describe('monthBars', () => {
  it('scales income and expenses against the largest value', () => {
    const month = (income: string, expenses: string) => ({
      month: '2026-11-01',
      partial: false,
      income,
      expenses,
      net_savings: '0',
      savings_rate: null,
    });
    expect(monthBars([month('1000', '500'), month('0', '2000')])).toEqual([
      { income: 50, expenses: 25 },
      { income: 0, expenses: 100 },
    ]);
  });
});
