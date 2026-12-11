import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import { isoDate } from './format';
import {
  type Agenda,
  type AgendaOccurrence,
  type MoneyAmount,
  type Paged,
  type PaymentType,
  type ScheduledPayment,
  monthStart,
} from './planning';

/** A scheduled payment with every attribute the API returns. */
export interface Schedule extends ScheduledPayment {
  merchant_id: string | null;
  frequency_day: number | null;
  start_date: string;
  end_date: string | null;
  shared_expense: boolean;
  tag_ids: string[];
  /** The series pays a loan's instalment: only the loan's contract changes it (newer servers). */
  loan_managed?: boolean;
  loan_account_id?: string | null;
  /** False when the viewer may only read it (newer servers; assume true when absent). */
  writable?: boolean;
}

/** Managed by a loan contract: confirm or skip only, never edit, pause or delete. */
export function isLoanManaged(schedule: Pick<Schedule, 'loan_managed'> | undefined): boolean {
  return schedule?.loan_managed === true;
}

export function isWritable(schedule: Pick<Schedule, 'writable'> | undefined): boolean {
  return schedule?.writable !== false;
}

export type Frequency = 'once' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';

export const FREQUENCIES: Frequency[] = ['once', 'daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];

export const PAYMENT_TYPE_LABELS: Record<PaymentType, string> = {
  expense: 'Gasto',
  income: 'Ingreso',
  transfer: 'Transferencia',
  household_contribution: 'Aportación al hogar',
};

export const PAYMENT_TYPE_GROUP_LABELS: Record<PaymentType, string> = {
  income: 'Ingresos',
  expense: 'Gastos',
  transfer: 'Transferencias',
  household_contribution: 'Aportaciones al hogar',
};

export interface ScheduleInput {
  title: string;
  amount: string;
  currency: string;
  frequency: Frequency;
  start_date: string;
  end_date: string | null;
  account_id: string;
  target_account_id: string | null;
  category_id: string | null;
  merchant_id: string | null;
  payment_type: PaymentType;
  auto_confirm: boolean;
  amount_estimated: boolean;
  shared_expense: boolean;
  tag_ids: string[];
}

export interface ForecastPoint {
  date: string;
  label: string;
  pessimistic: { amount: number };
  normal: { amount: number };
  optimistic: { amount: number };
}

export interface Forecast {
  start_date: string;
  end_date: string;
  current_balance: MoneyAmount;
  projected_monthly_savings: MoneyAmount;
  history_months: number;
  scheduled_event_count: number;
  account_id?: string;
  chart: { points: ForecastPoint[] };
  // Newer servers only: the classic forecast's breakdown.
  ending_balances?: Record<Scenario, MoneyAmount>;
  historical_monthly_savings?: MoneyAmount;
  scheduled_monthly_change?: MoneyAmount;
  irregular_reserve?: MoneyAmount;
  ignored_one_time_count?: number;
  /** Wealth forecast only; null without investment history. */
  expected_investment_return?: string | null;
  expected_investment_return_equivalent?: MoneyAmount | null;
}

export type Scenario = 'pessimistic' | 'normal' | 'optimistic';

export const SCENARIOS: { key: Scenario; label: string }[] = [
  { key: 'pessimistic', label: 'Pesimista' },
  { key: 'normal', label: 'Normal' },
  { key: 'optimistic', label: 'Optimista' },
];

/** Ending balance per scenario: the server's when given, else the chart's last point. */
export function endingBalances(forecast: Forecast): Record<Scenario, number> | null {
  if (forecast.ending_balances) {
    return {
      pessimistic: Number(forecast.ending_balances.pessimistic.amount),
      normal: Number(forecast.ending_balances.normal.amount),
      optimistic: Number(forecast.ending_balances.optimistic.amount),
    };
  }
  const last = forecast.chart.points.at(-1);
  return last ? { pessimistic: last.pessimistic.amount, normal: last.normal.amount, optimistic: last.optimistic.amount } : null;
}

export const HORIZONS: { months: number; label: string }[] = [
  { months: 1, label: 'Mes siguiente' },
  { months: 3, label: '3 meses' },
  { months: 6, label: '6 meses' },
  { months: 12, label: '1 año' },
  { months: 36, label: '3 años' },
];

/** Like ScheduledPayment#occurrences_per_year. */
export function occurrencesPerYear(frequency: string): number {
  switch (frequency) {
    case 'daily':
      return 365;
    case 'weekly':
      return 52;
    case 'biweekly':
      return 26;
    case 'monthly':
      return 12;
    case 'quarterly':
      return 4;
    case 'yearly':
      return 1;
    default:
      return 0;
  }
}

/** Monthly saving that spreads a quarterly or yearly expense (ScheduledPayment#monthly_provision_amount). */
export function monthlyProvision(schedule: Pick<Schedule, 'payment_type' | 'frequency' | 'amount'>): number | null {
  if (schedule.payment_type !== 'expense') return null;
  if (schedule.frequency === 'quarterly') return Math.abs(Number(schedule.amount)) / 3;
  if (schedule.frequency === 'yearly') return Math.abs(Number(schedule.amount)) / 12;
  return null;
}

export interface FlowTotal {
  type: PaymentType;
  currency: string;
  /** Every non-skipped occurrence of the month. */
  total: number;
  /** Already confirmed. */
  done: number;
  count: number;
  open: number;
}

/**
 * Month totals per movement type and currency, like the classic month groups:
 * skipped occurrences do not count; confirmed ones count with their real amount.
 */
export function monthFlow(
  occurrences: readonly AgendaOccurrence[],
  typeOf: (occurrence: AgendaOccurrence) => PaymentType | undefined,
): FlowTotal[] {
  const totals = new Map<string, FlowTotal>();
  for (const occurrence of occurrences) {
    if (occurrence.status === 'skipped' || occurrence.status === 'rejected') continue;
    const type = typeOf(occurrence);
    if (!type) continue;
    const key = `${type}:${occurrence.currency}`;
    const row = totals.get(key) ?? { type, currency: occurrence.currency, total: 0, done: 0, count: 0, open: 0 };
    const amount = Math.abs(Number(occurrence.amount));
    row.total += amount;
    row.count += 1;
    if (occurrence.status === 'confirmed') row.done += amount;
    else row.open += 1;
    totals.set(key, row);
  }
  return [...totals.values()].sort((a, b) => FLOW_ORDER.indexOf(a.type) - FLOW_ORDER.indexOf(b.type) || a.currency.localeCompare(b.currency));
}

/** Order of the Agenda's movement types: what comes in, what goes out, what moves between accounts. */
export const FLOW_ORDER: readonly PaymentType[] = ['income', 'expense', 'transfer', 'household_contribution'];

/** Rows split by payment type in FLOW_ORDER, empty types left out (classic's scheduled_payments/_occurrences). */
export function groupByType<T extends { type: PaymentType }>(rows: readonly T[]): { type: PaymentType; rows: T[] }[] {
  return FLOW_ORDER.map((type) => ({ type, rows: rows.filter((row) => row.type === type) })).filter((group) => group.rows.length > 0);
}

export interface PlanningRow {
  categoryId: string | null;
  currency: string;
  monthly: number;
  annual: number;
  estimated: boolean;
}

/** Recurring cost of active recurring expenses per category and currency (ScheduledPayment::Agenda#planning_breakdown). */
export function planningBreakdown(schedules: readonly Schedule[]): PlanningRow[] {
  const rows = new Map<string, PlanningRow>();
  for (const schedule of schedules) {
    if (schedule.status !== 'active' || schedule.payment_type !== 'expense' || schedule.frequency === 'once') continue;
    const annual = Math.abs(Number(schedule.amount)) * occurrencesPerYear(schedule.frequency);
    const key = `${schedule.category_id ?? ''}:${schedule.currency}`;
    const row = rows.get(key) ?? { categoryId: schedule.category_id, currency: schedule.currency, monthly: 0, annual: 0, estimated: false };
    row.annual += annual;
    row.monthly += annual / 12;
    row.estimated ||= schedule.amount_estimated;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.annual - a.annual);
}

/** Annual totals per currency of the same rows. */
export function annualTotals(rows: readonly PlanningRow[]): { currency: string; amount: number }[] {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.annual);
  return [...totals].map(([currency, amount]) => ({ currency, amount }));
}

export interface CalendarDay {
  date: string;
  day: number;
  inMonth: boolean;
}

/** Monday-first weeks covering the month. */
export function calendarDays(month: Date): CalendarDay[] {
  const first = monthStart(month);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const start = new Date(first);
  start.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  const end = new Date(last);
  end.setDate(last.getDate() + (6 - ((last.getDay() + 6) % 7)));
  const days: CalendarDay[] = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    days.push({ date: isoDate(cursor), day: cursor.getDate(), inMonth: cursor.getMonth() === first.getMonth() });
  }
  return days;
}

/** Scheduled payments and their occurrences (/api/v1/actions). */
@Injectable({ providedIn: 'root' })
export class AgendaApi {
  private readonly api = inject(Api);

  async agenda(month: Date): Promise<Agenda> {
    const first = await this.api.action<Agenda>('get_agenda', { month: isoDate(monthStart(month)), per_page: 100 });
    const data: AgendaOccurrence[] = [...first.data];
    for (let page = first.pagination.next_page; page && page <= 20; ) {
      const next = await this.api.action<Agenda>('get_agenda', { month: isoDate(monthStart(month)), per_page: 100, page });
      data.push(...next.data);
      page = next.pagination.next_page;
    }
    return { ...first, data };
  }

  async schedules(): Promise<Schedule[]> {
    const items: Schedule[] = [];
    for (let page = 1; page <= 50; page++) {
      const result = await this.api.action<Paged<Schedule>>('list_scheduled_payments', { page, per_page: 100 });
      items.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return items;
  }

  confirm(paymentId: string, scheduledDate: string, confirmDate?: string, amount?: string): Promise<unknown> {
    return this.api.write('confirm_scheduled_date', {
      scheduled_payment_id: paymentId,
      scheduled_date: scheduledDate,
      ...(confirmDate ? { confirm_date: confirmDate } : {}),
      ...(amount ? { amount } : {}),
    });
  }

  skip(paymentId: string, scheduledDate: string): Promise<unknown> {
    return this.api.write('skip_scheduled_date', { scheduled_payment_id: paymentId, scheduled_date: scheduledDate });
  }

  /** Undo a confirmation and remove its associated movements. */
  retract(paymentId: string, occurrenceId: string): Promise<unknown> {
    return this.api.write('retract_scheduled_entry', { scheduled_payment_id: paymentId, occurrence_id: occurrenceId });
  }

  /** Bring back a skipped or rejected occurrence. */
  restore(paymentId: string, occurrenceId: string): Promise<unknown> {
    return this.api.write('restore_scheduled_entry', { scheduled_payment_id: paymentId, occurrence_id: occurrenceId });
  }

  setStatus(paymentId: string, status: 'active' | 'paused'): Promise<unknown> {
    return this.api.write('set_scheduled_payment_status', { scheduled_payment_id: paymentId, status });
  }

  remove(paymentId: string): Promise<unknown> {
    return this.api.write('delete_scheduled_payment', { scheduled_payment_id: paymentId });
  }

  create(input: ScheduleInput): Promise<Schedule> {
    return this.api.write('create_scheduled_payment', { ...input });
  }

  update(paymentId: string, input: Partial<ScheduleInput>): Promise<Schedule> {
    return this.api.write('update_scheduled_payment', { scheduled_payment_id: paymentId, ...input });
  }

  /** Generates the pending occurrences already due (classic "Ejecutar ahora", per series). */
  runDue(paymentId: string): Promise<{ generated: number }> {
    return this.api.write('run_scheduled_payments', { scheduled_payment_id: paymentId });
  }

  wealthForecast(horizon: number, includeAgenda: boolean): Promise<Forecast> {
    return this.api.action('get_wealth_forecast', { horizon_months: horizon, include_agenda: includeAgenda });
  }

  accountForecast(accountId: string, horizon: number): Promise<Forecast> {
    return this.api.action('get_account_forecast', { account_id: accountId, horizon_months: horizon });
  }
}
