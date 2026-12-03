import { downsample, evolution, fromDate, monthlyFlows, periodRate, simpleRate, valueOn } from './model';

describe('managed portfolio model', () => {
  const values = [
    { date: '2026-01-31', cents: 100_000 },
    { date: '2026-02-28', cents: 160_000 },
    { date: '2026-03-31', cents: 170_000 },
  ];
  // 50 € of profit in February, 10 € in March; the rest of the change is money put in.
  const profit = [
    { date: '2026-01-30', cents: 0 },
    { date: '2026-02-28', cents: 5_000 },
    { date: '2026-03-31', cents: 6_000 },
  ];

  it('reads the last point on or before a date', () => {
    expect(valueOn(values, '2026-01-01')).toBe(0);
    expect(valueOn(values, '2026-02-15')).toBe(100_000);
    expect(valueOn(values, '2026-12-01')).toBe(170_000);
  });

  it('splits the value into capital put in and profit, across portfolios', () => {
    const later = { values: [{ date: '2026-02-28', cents: 20_000 }], profit: [] };
    expect(evolution([{ values, profit }, later])).toEqual([
      { date: '2026-01-31', value: 100_000, invested: 100_000, profit: 0 },
      { date: '2026-02-28', value: 180_000, invested: 175_000, profit: 5_000 },
      { date: '2026-03-31', value: 190_000, invested: 184_000, profit: 6_000 },
    ]);
  });

  it('starts a period at the last point before it', () => {
    const points = evolution([{ values, profit }]);
    expect(fromDate(points, '2026-02-15').map((point) => point.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
    expect(fromDate(points, '2026-03-01').map((point) => point.date)).toEqual(['2026-02-28', '2026-03-31']);
    expect(fromDate(points, undefined)).toHaveLength(3);
  });

  it('counts the money put in each month', () => {
    const points = evolution([{ values, profit }]);
    expect(monthlyFlows(points, 3, '2026-03-31')).toEqual([
      { month: '2026-01', net: 100_000 },
      { month: '2026-02', net: 55_000 },
      { month: '2026-03', net: 9_000 },
    ]);
    expect(monthlyFlows(points, 12, '2026-03-31')[0].month).toBe('2025-12');
  });

  it('measures returns on the capital at work', () => {
    const points = evolution([{ values, profit }]).slice(1);
    // 10 € of profit over a 1.600 € opening value plus half of the 90 € put in.
    expect(periodRate(points)).toBeCloseTo(1_000 / 164_500);
    expect(simpleRate(6_000, 164_000)).toBeCloseTo(0.0366, 3);
    expect(simpleRate(10, 0)).toBeNull();
  });

  it('keeps the ends when thinning a series', () => {
    const series = Array.from({ length: 10 }, (_, index) => index);
    expect(downsample(series, 4)).toEqual([0, 3, 6, 9]);
    expect(downsample(series, 20)).toHaveLength(10);
  });
});
