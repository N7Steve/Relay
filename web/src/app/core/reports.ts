import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import { isoDate } from './format';
import type { MoneyAmount } from './planning';

// ── Periods ────────────────────────────────────────────────────

export type ReportPeriodType = 'monthly' | 'quarterly' | 'ytd' | 'last_6_months' | 'custom';

export interface ReportPeriod {
  type: ReportPeriodType;
  start: Date;
  end: Date;
}

export const PERIOD_TYPES: { value: ReportPeriodType; label: string }[] = [
  { value: 'monthly', label: 'Mensual' },
  { value: 'quarterly', label: 'Trimestral' },
  { value: 'ytd', label: 'Año en curso' },
  { value: 'last_6_months', label: 'Últimos 6 meses' },
  { value: 'custom', label: 'Personalizado' },
];

/**
 * First day of the (custom) month containing `date`, as Family#custom_month_start_for:
 * with a month start day of 25, 30 November belongs to the month starting 25 November
 * and 10 November to the one starting 25 October.
 */
export function customMonthStart(date: Date, startDay = 1): Date {
  const y = date.getFullYear();
  const m = date.getMonth();
  return date.getDate() >= startDay ? new Date(y, m, startDay) : new Date(y, m - 1, startDay);
}

/** Last day of the (custom) month containing `date`. */
export function customMonthEnd(date: Date, startDay = 1): Date {
  const start = customMonthStart(date, startDay);
  return new Date(start.getFullYear(), start.getMonth() + 1, start.getDate() - 1);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function addMonths(date: Date, months: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + months, date.getDate());
}

/**
 * The current period of a type, as in the classic reports (anchored on `today`).
 * `startDay` is the family's month start day: monthly, quarterly and 6-month
 * periods follow those custom months.
 */
export function periodFor(type: ReportPeriodType, today = new Date(), custom?: { start: Date; end: Date }, startDay = 1): ReportPeriod {
  const y = today.getFullYear();
  const m = today.getMonth();
  switch (type) {
    case 'monthly':
      return { type, start: customMonthStart(today, startDay), end: customMonthEnd(today, startDay) };
    case 'quarterly': {
      const start = customMonthStart(new Date(y, m - (m % 3), 1), startDay);
      return { type, start, end: addDays(addMonths(start, 3), -1) };
    }
    case 'ytd':
      return { type, start: new Date(y, 0, 1), end: new Date(y, m, today.getDate()) };
    case 'last_6_months':
      return { type, start: customMonthStart(new Date(y, m - 5, today.getDate()), startDay), end: customMonthEnd(today, startDay) };
    case 'custom':
      return { type, start: custom?.start ?? new Date(y, m, 1), end: custom?.end ?? new Date(y, m, today.getDate()) };
  }
}

/**
 * The previous (-1) or next (+1) period of the same type, with the classic
 * navigation rules. Custom periods shift by their own length.
 */
export function shiftPeriod(period: ReportPeriod, step: -1 | 1, startDay = 1, today = new Date()): ReportPeriod {
  const { type, start, end } = period;
  switch (type) {
    case 'monthly': {
      const next = customMonthStart(step < 0 ? addDays(start, -15) : addDays(end, 15), startDay);
      return { type, start: next, end: customMonthEnd(next, startDay) };
    }
    case 'quarterly': {
      const next = customMonthStart(step < 0 ? addDays(addMonths(start, -2), -15) : addDays(end, 15), startDay);
      return { type, start: next, end: addDays(addMonths(next, 3), -1) };
    }
    case 'last_6_months': {
      if (step < 0) {
        return { type, start: customMonthStart(addDays(addMonths(start, -5), -15), startDay), end: customMonthEnd(addDays(start, -15), startDay) };
      }
      const next = customMonthStart(addDays(end, 15), startDay);
      const nextEnd = customMonthEnd(customMonthStart(addDays(addMonths(next, 5), 15), startDay), startDay);
      const current = customMonthStart(today, startDay);
      // Never past the 6 months that end with the current one.
      if (addDays(nextEnd, 1) >= current) return { type, start: addMonths(current, -5), end: customMonthEnd(current, startDay) };
      return { type, start: next, end: nextEnd };
    }
    case 'ytd': {
      const year = start.getFullYear() + step;
      const end = year === today.getFullYear() ? new Date(year, today.getMonth(), today.getDate()) : new Date(year, 11, 31);
      return { type, start: new Date(year, 0, 1), end };
    }
    case 'custom': {
      const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
      return {
        type,
        start: new Date(start.getFullYear(), start.getMonth(), start.getDate() + days * step),
        end: new Date(end.getFullYear(), end.getMonth(), end.getDate() + days * step),
      };
    }
  }
}

export function periodDays(period: Pick<ReportPeriod, 'start' | 'end'>): number {
  return Math.round((period.end.getTime() - period.start.getTime()) / 86_400_000) + 1;
}

const monthYear = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
const shortDay = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

export function periodLabel(period: ReportPeriod): string {
  const { type, start, end } = period;
  // Custom months (start day other than 1) read better as their dates.
  const calendar = start.getDate() === 1;
  if (type === 'monthly' && calendar) return monthYear.format(start);
  if (type === 'quarterly' && calendar) return `${Math.floor(start.getMonth() / 3) + 1}.º trimestre ${start.getFullYear()}`;
  if (type === 'ytd') return `Año ${start.getFullYear()} (hasta ${shortDay.format(end)})`;
  return `${shortDay.format(start)} – ${shortDay.format(end)}`;
}

// ── API types ──────────────────────────────────────────────────

export interface ActivityReport {
  currency: string;
  period: { start_date: string; end_date: string };
  previous_period: { start_date: string; end_date: string };
  current: { income: MoneyAmount; expenses: MoneyAmount; investment_return: MoneyAmount };
  previous: { income: MoneyAmount; expenses: MoneyAmount; investment_return: MoneyAmount };
  net_savings: MoneyAmount;
  adjusted_expenses: MoneyAmount;
  adjusted_savings: MoneyAmount;
  income_change_percent: string | null;
  expense_change_percent: string | null;
}

export interface SankeyNode {
  id: string;
  name: string;
  kind: 'cash_flow' | 'income' | 'expense' | 'surplus' | 'deficit' | string;
  value: string;
  percentage: string;
  category_id: string | null;
  color: string | null;
}

export interface SankeyLink {
  source: number;
  target: number;
  value: string;
  percentage: string;
}

export interface CashFlow {
  currency: string;
  period: { start_date: string; end_date: string };
  sankey: {
    income: string;
    spending: string;
    net_savings: string;
    nodes: SankeyNode[];
    links: SankeyLink[];
  };
}

export interface TrendPoint {
  date: string;
  amount: string;
}

export interface SpendingTrend {
  currency: string;
  previous_period: { start_date: string; end_date: string };
  current_total: string;
  comparison_total: string;
  delta: string;
  current: TrendPoint[];
  previous: TrendPoint[];
  /**
   * Average cumulative spending of the last 12 months on the period's days
   * (the period moved back by whole months); null without history. Older
   * servers leave it out.
   */
  average?: TrendPoint[] | null;
  /** Windows with history behind `average` (12 at most). */
  average_periods?: number;
}

export interface SummaryMonth {
  month: string;
  partial: boolean;
  income: string;
  expenses: string;
  adjusted_expenses?: string;
  net_savings: string;
  savings_rate: string | null;
}

export interface MonthlySummaryReport {
  currency: string;
  months: SummaryMonth[];
  averages: { months_counted: number; income: string; expenses: string; net_savings: string; savings_rate: string | null };
}

export interface CategoryRow {
  category_id: string | null;
  name: string;
  amount: string;
  weight: string;
  /** Gross amounts of its subcategories on the same side of the report. */
  subcategories?: { category_id: string; name: string; amount: string }[];
}

export interface CategoryBreakdown {
  currency: string;
  income: CategoryRow[];
  expenses: CategoryRow[];
  total_income: string;
  total_expenses: string;
}

export interface CountRow {
  /** Null for the movements without merchant. */
  name: string | null;
  amount: string;
  transactions_count: number;
  average: string;
  weight?: number | string;
  merchant_id?: string | null;
  tag_id?: string | null;
}

export interface CountBreakdown {
  currency: string;
  expenses: CountRow[];
  income: CountRow[];
  total_expenses?: string;
  total_income?: string;
}

export interface InvestmentSummary {
  currency: string;
  portfolio_value: MoneyAmount;
  cash: MoneyAmount;
  holdings: MoneyAmount;
  unrealized_gains: MoneyAmount;
  /** Contributions and withdrawals of the period: buys and sells of traded accounts plus transfers in and out of managed portfolios. */
  totals: { contributions: MoneyAmount; withdrawals: MoneyAmount; dividends: MoneyAmount; interest: MoneyAmount; trades_count: number };
  /** Market return of the period, managed portfolios included. */
  period_return?: MoneyAmount;
  return_trend?: ReturnTrend | null;
  /** Managed portfolios (roboadvisors): totals for the period and lifetime. */
  managed_totals?: {
    portfolio_value: MoneyAmount;
    period_contributions: MoneyAmount;
    period_withdrawals: MoneyAmount;
    period_return: MoneyAmount;
    total_return_trend: ReturnTrend | null;
  } | null;
  managed_accounts?: {
    account_id: string;
    name?: string;
    tax_treatment: string | null;
    period_return: MoneyAmount;
    total_return_trend?: ReturnTrend | null;
  }[];
}

export interface ReturnTrend {
  value: MoneyAmount;
  percent: number | null;
  percent_formatted: string;
  current?: MoneyAmount;
  previous?: MoneyAmount;
}

/** Balance sheet today, with totals per account type. */
export interface NetWorthSnapshot {
  currency: string;
  net_worth: MoneyAmount;
  assets: MoneyAmount;
  liabilities: MoneyAmount;
  asset_groups?: NetWorthGroup[];
  liability_groups?: NetWorthGroup[];
}

export interface NetWorthGroup {
  key: string;
  name: string;
  color: string | null;
  total: string;
  accounts_count: number;
}

export interface SharedExpenses {
  currency: string;
  debt: { pending_debt: MoneyAmount; has_data: boolean };
  adjusted_expenses: MoneyAmount;
  rent_income: MoneyAmount;
}

export interface NetWorthPoints {
  currency: string;
  points: { date: string; value: MoneyAmount }[];
}

/** Reporting operations from /api/v1/actions. */
@Injectable({ providedIn: 'root' })
export class Reports {
  private readonly api = inject(Api);

  private range(period: Pick<ReportPeriod, 'start' | 'end'>) {
    return { start_date: isoDate(period.start), end_date: isoDate(period.end) };
  }

  /** Personal activity: household accounts the user belongs to stay out (their share is in the breakdown). */
  activity(period: ReportPeriod): Promise<ActivityReport> {
    return this.api.action('get_activity_report', this.range(period));
  }

  cashFlow(through: Date, startDay: number): Promise<CashFlow> {
    return this.api.get('/cash_flow', { view: 'sankey', ...this.range({ start: customMonthStart(through, startDay), end: through }) });
  }

  spendingTrend(period: ReportPeriod): Promise<SpendingTrend> {
    return this.api.action('get_spending_trend', this.range(period));
  }

  monthlySummary(months: number, endMonth: Date): Promise<MonthlySummaryReport> {
    return this.api.action('get_monthly_summary', {
      months,
      end_month: isoDate(new Date(endMonth.getFullYear(), endMonth.getMonth(), 1)),
    });
  }

  categories(period: ReportPeriod): Promise<CategoryBreakdown> {
    return this.api.action('get_category_report', this.range(period));
  }

  merchants(period: ReportPeriod): Promise<CountBreakdown> {
    return this.api.action('get_merchant_report', { ...this.range(period), limit: 15 });
  }

  tags(period: ReportPeriod): Promise<CountBreakdown> {
    return this.api.action('get_tag_report', { ...this.range(period), limit: 15 });
  }

  investments(period: ReportPeriod): Promise<InvestmentSummary> {
    return this.api.action('get_investment_report', this.range(period));
  }

  sharedExpenses(period: ReportPeriod): Promise<SharedExpenses> {
    return this.api.action('get_shared_expenses', this.range(period));
  }

  netWorth(start: Date, end: Date): Promise<NetWorthPoints> {
    return this.api.action('get_net_worth_series', { start_date: isoDate(start), end_date: isoDate(end) });
  }

  netWorthSnapshot(): Promise<NetWorthSnapshot> {
    return this.api.action('get_net_worth');
  }
}

// ── Chart helpers ──────────────────────────────────────────────

export interface SankeyLayoutNode {
  node: SankeyNode;
  x: number;
  y: number;
  height: number;
  color: string;
}

export interface SankeyLayoutLink {
  path: string;
  width: number;
  color: string;
  label: string;
}

const NEUTRAL = 'var(--color-gray-400)';
const SURPLUS = 'var(--color-green-500)';
const DEFICIT = 'var(--color-red-500)';

/**
 * Three-column layout: income sources on the left, the cash-flow node in the
 * middle, expenses (and the surplus) on the right. Heights are proportional to
 * value inside a `height`-tall box.
 */
export function sankeyLayout(
  nodes: readonly SankeyNode[],
  links: readonly SankeyLink[],
  width = 800,
  height = 360,
  nodeWidth = 12,
  gap = 8,
): { nodes: SankeyLayoutNode[]; links: SankeyLayoutLink[] } {
  const hub = nodes.findIndex((node) => node.kind === 'cash_flow');
  if (hub < 0 || !links.length) return { nodes: [], links: [] };
  const left = links.filter((link) => link.target === hub).map((link) => link.source);
  const right = links.filter((link) => link.source === hub).map((link) => link.target);
  const value = (index: number) => Math.max(0, Number(nodes[index].value));
  const colorOf = (node: SankeyNode) =>
    node.color ?? (node.kind === 'surplus' ? SURPLUS : node.kind === 'deficit' ? DEFICIT : NEUTRAL);

  const columnTotal = (ids: number[]) => ids.reduce((sum, id) => sum + value(id), 0);
  const total = Math.max(columnTotal(left), columnTotal(right), value(hub), 1);
  const maxCount = Math.max(left.length, right.length, 1);
  const scale = (height - gap * (maxCount - 1)) / total;

  const placed = new Map<number, SankeyLayoutNode>();
  const column = (ids: number[], x: number) => {
    const used = columnTotal(ids) * scale + gap * Math.max(0, ids.length - 1);
    let y = (height - used) / 2;
    for (const id of [...ids].sort((a, b) => value(b) - value(a))) {
      const h = Math.max(1, value(id) * scale);
      placed.set(id, { node: nodes[id], x, y, height: h, color: colorOf(nodes[id]) });
      y += h + gap;
    }
  };
  column(left, 0);
  column(right, width - nodeWidth);
  const hubHeight = Math.max(columnTotal(left), columnTotal(right)) * scale;
  placed.set(hub, { node: nodes[hub], x: (width - nodeWidth) / 2, y: (height - hubHeight) / 2, height: hubHeight, color: NEUTRAL });

  const outLinks: SankeyLayoutLink[] = [];
  const hubNode = placed.get(hub)!;
  let hubIn = hubNode.y;
  let hubOut = hubNode.y;
  const curve = (x0: number, y0: number, x1: number, y1: number, w: number) => {
    const mid = (x0 + x1) / 2;
    return `M${x0},${y0} C${mid},${y0} ${mid},${y1} ${x1},${y1} L${x1},${y1 + w} C${mid},${y1 + w} ${mid},${y0 + w} ${x0},${y0 + w} Z`;
  };
  const ordered = (ids: number[]) => [...ids].sort((a, b) => placed.get(a)!.y - placed.get(b)!.y);
  for (const id of ordered(left)) {
    const from = placed.get(id)!;
    const w = from.height;
    outLinks.push({ path: curve(from.x + nodeWidth, from.y, hubNode.x, hubIn, w), width: w, color: from.color, label: from.node.name });
    hubIn += w;
  }
  for (const id of ordered(right)) {
    const to = placed.get(id)!;
    const w = to.height;
    outLinks.push({ path: curve(hubNode.x + nodeWidth, hubOut, to.x, to.y, w), width: w, color: to.color, label: to.node.name });
    hubOut += w;
  }
  return { nodes: [...placed.values()], links: outLinks };
}

/** Polyline points ("x,y …") for cumulative series on a shared scale; `average` is optional. */
export function cumulativePaths(
  current: readonly TrendPoint[],
  previous: readonly TrendPoint[],
  width = 800,
  height = 220,
  pad = 8,
  average: readonly TrendPoint[] = [],
): { current: string; previous: string; average: string; max: number; days: number } {
  const days = Math.max(current.length, previous.length, average.length, 2);
  const max = Math.max(1, ...[...current, ...previous, ...average].map((p) => Number(p.amount)));
  const toPath = (points: readonly TrendPoint[]) =>
    points
      .map((point, index) => {
        const x = (index / (days - 1)) * width;
        const y = pad + (1 - Number(point.amount) / max) * (height - pad * 2);
        return `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  return { current: toPath(current), previous: toPath(previous), average: toPath(average), max, days };
}
