import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import { isoDate } from './format';

export interface Paged<T> {
  data: T[];
  pagination: { page: number; per_page: number; total_count: number; next_page: number | null };
}

export interface MoneyAmount {
  amount: string;
  currency: string;
}

// ── Agenda ─────────────────────────────────────────────────────

export type PaymentType = 'expense' | 'income' | 'transfer' | 'household_contribution';

export function isTransferBased(type: PaymentType): boolean {
  return type === 'transfer' || type === 'household_contribution';
}
export type OccurrenceStatus = 'scheduled' | 'pending' | 'confirmed' | 'rejected' | 'skipped';

export interface ScheduledPayment {
  id: string;
  title: string;
  account_id: string;
  target_account_id: string | null;
  category_id: string | null;
  merchant_id?: string | null;
  frequency: string;
  payment_type: PaymentType;
  next_run_date: string | null;
  amount: string;
  currency: string;
  status: 'active' | 'paused' | 'completed';
  auto_confirm: boolean;
  amount_estimated: boolean;
}

export interface AgendaOccurrence {
  scheduled_payment_id: string;
  scheduled_date: string;
  occurrence_id: string | null;
  status: OccurrenceStatus;
  amount: string;
  currency: string;
  /** Newer servers only: the amount is an estimate (never once confirmed). */
  amount_estimated?: boolean;
  /** Newer servers only: open and dated before today. */
  overdue?: boolean;
}

export interface Agenda {
  month: string;
  remaining_expenses: MoneyAmount[];
  recurring_monthly_expenses: MoneyAmount[];
  /** Newer servers only. */
  recurring_annual_expenses?: MoneyAmount[];
  active_count: number;
  pending_count: number;
  /** Newer servers only: generated occurrences still pending from earlier months. */
  older_pending?: { count: number; first_date: string | null };
  data: AgendaOccurrence[];
  pagination: Paged<unknown>['pagination'];
}

export const OCCURRENCE_LABELS: Record<OccurrenceStatus, string> = {
  scheduled: 'Programado',
  pending: 'Pendiente',
  confirmed: 'Confirmado',
  rejected: 'Rechazado',
  skipped: 'Omitido',
};

export const FREQUENCY_LABELS: Record<string, string> = {
  once: 'Una vez',
  daily: 'Diario',
  weekly: 'Semanal',
  biweekly: 'Quincenal',
  monthly: 'Mensual',
  quarterly: 'Trimestral',
  yearly: 'Anual',
};

export function isOpen(status: OccurrenceStatus): boolean {
  return status === 'scheduled' || status === 'pending';
}

// ── Reports ────────────────────────────────────────────────────

export interface ReportMonth {
  month: string;
  partial: boolean;
  income: string;
  expenses: string;
  net_savings: string;
  savings_rate: string | null;
}

export interface MonthlySummary {
  currency: string;
  months: ReportMonth[];
  averages: { months_counted: number; income: string; expenses: string; net_savings: string; savings_rate: string | null };
}

export interface CategoryReport {
  currency: string;
  income: { category_id: string | null; name: string; amount: string; weight: string }[];
  expenses: { category_id: string | null; name: string; amount: string; weight: string }[];
  total_income: string;
  total_expenses: string;
}

export interface NetWorthSeries {
  currency: string;
  points: { date: string; value: MoneyAmount }[];
}

/** First day of the month that contains `date`, shifted by `offset` months. */
export function monthStart(date: Date, offset = 0): Date {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

export function monthEnd(month: Date): Date {
  return new Date(month.getFullYear(), month.getMonth() + 1, 0);
}

const monthFormat = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
export function monthLabel(month: Date): string {
  return monthFormat.format(month);
}

/** Decimal string to minor units (2 decimals unless the currency says otherwise). */
export function toCents(value: string | null | undefined, units = 100): number {
  return Math.round(Number(value ?? 0) * units);
}

/** Planning operations from /api/v1/actions. */
@Injectable({ providedIn: 'root' })
export class Planning {
  private readonly api = inject(Api);

  agenda(month: Date): Promise<Agenda> {
    return this.api.action('get_agenda', { month: isoDate(monthStart(month)), per_page: 100 });
  }

  async scheduledPayments(): Promise<ScheduledPayment[]> {
    return this.all<ScheduledPayment>('list_scheduled_payments');
  }

  confirmOccurrence(paymentId: string, date: string): Promise<unknown> {
    return this.api.write('confirm_scheduled_date', { scheduled_payment_id: paymentId, scheduled_date: date });
  }

  skipOccurrence(paymentId: string, date: string): Promise<unknown> {
    return this.api.write('skip_scheduled_date', { scheduled_payment_id: paymentId, scheduled_date: date });
  }

  monthlySummary(months: number, endMonth: Date): Promise<MonthlySummary> {
    return this.api.action('get_monthly_summary', { months, end_month: isoDate(monthStart(endMonth)) });
  }

  categoryReport(start: Date, end: Date): Promise<CategoryReport> {
    return this.api.action('get_category_report', { start_date: isoDate(start), end_date: isoDate(end) });
  }

  netWorthSeries(start: Date, end: Date): Promise<NetWorthSeries> {
    return this.api.action('get_net_worth_series', { start_date: isoDate(start), end_date: isoDate(end) });
  }

  private async all<T>(operation: string, args: Record<string, unknown> = {}): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; page <= 50; page++) {
      const result = await this.api.action<Paged<T>>(operation, { ...args, page, per_page: 100 });
      items.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return items;
  }
}
