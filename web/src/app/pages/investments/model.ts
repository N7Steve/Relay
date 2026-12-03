/**
 * Managed portfolios (roboadvisors) as Relay tracks them: their value is declared with
 * update_managed_portfolio_value and money goes in or out by transfers. Each portfolio's value
 * history comes from its balances and its cumulative return from get_managed_portfolio_performance,
 * whose daily profit leaves contributions and withdrawals out. What is left of the value is the
 * capital put in: invested = value − cumulative profit.
 */

export interface DatedCents {
  date: string;
  cents: number;
}

/** One portfolio's history: daily values and cumulative lifetime profit, both sorted by date. */
export interface PortfolioHistory {
  values: readonly DatedCents[];
  profit: readonly DatedCents[];
}

export interface EvolutionPoint {
  date: string;
  value: number;
  invested: number;
  profit: number;
}

export interface MonthFlow {
  /** YYYY-MM. */
  month: string;
  /** Contributions less withdrawals, in cents. */
  net: number;
}

/** The last point on or before `date` (series sorted by date); `fallback` before the first. */
export function valueOn(points: readonly DatedCents[], date: string, fallback = 0): number {
  let low = 0;
  let high = points.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (points[middle].date <= date) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found < 0 ? fallback : points[found].cents;
}

/** Joint value, capital put in and profit on every date any portfolio has a value. */
export function evolution(portfolios: readonly PortfolioHistory[]): EvolutionPoint[] {
  const dates = [...new Set(portfolios.flatMap((portfolio) => portfolio.values.map((point) => point.date)))].sort();
  return dates.map((date) => {
    let value = 0;
    let profit = 0;
    for (const portfolio of portfolios) {
      if (!portfolio.values.length || portfolio.values[0].date > date) continue;
      value += valueOn(portfolio.values, date);
      profit += valueOn(portfolio.profit, date);
    }
    return { date, value, invested: value - profit, profit };
  });
}

/** The points from `start` on, led by the last one before it so the chart starts where the period does. */
export function fromDate(points: readonly EvolutionPoint[], start: string | undefined): EvolutionPoint[] {
  if (!start) return [...points];
  const first = points.findIndex((point) => point.date >= start);
  if (first < 0) return points.length ? [points.at(-1)!] : [];
  return points.slice(Math.max(0, first - 1));
}

/** At most `max` points, evenly spaced, always keeping the first and the last. */
export function downsample<T>(points: readonly T[], max: number): T[] {
  if (points.length <= max) return [...points];
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, index) => points[Math.round(index * step)]);
}

const monthKey = (date: string) => date.slice(0, 7);

function monthEnd(month: string): string {
  const [year, number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, '0')}`;
}

function previousMonth(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`;
}

/**
 * Net money put into the portfolios each month (contributions less withdrawals): the change of
 * the capital invested between month ends. The last `count` months up to `today`'s.
 */
export function monthlyFlows(points: readonly EvolutionPoint[], count: number, today: string): MonthFlow[] {
  if (!points.length) return [];
  const invested = points.map((point) => ({ date: point.date, cents: point.invested }));
  const months: string[] = [];
  for (let month = monthKey(today); months.length < count; month = previousMonth(month)) {
    months.unshift(month);
    if (monthEnd(month) < points[0].date) break;
  }
  return months.map((month) => ({
    month,
    net: valueOn(invested, monthEnd(month)) - valueOn(invested, monthEnd(previousMonth(month))),
  }));
}

/**
 * Return of a period on the capital at work (modified Dietz): profit over the opening value plus
 * half the net money put in. null without capital to measure it against.
 */
export function periodRate(points: readonly EvolutionPoint[]): number | null {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points.at(-1)!;
  const flows = last.invested - first.invested;
  const base = first.value + flows / 2;
  return base > 0 ? (last.profit - first.profit) / base : null;
}

/** Return on the capital put in. */
export function simpleRate(profit: number, invested: number): number | null {
  return invested > 0 ? profit / invested : null;
}
