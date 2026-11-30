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

export type PaymentType = 'expense' | 'income' | 'transfer';
export type OccurrenceStatus = 'scheduled' | 'pending' | 'confirmed' | 'rejected' | 'skipped';

export interface ScheduledPayment {
  id: string;
  title: string;
  account_id: string;
  target_account_id: string | null;
  category_id: string | null;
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
}

export interface Agenda {
  month: string;
  remaining_expenses: MoneyAmount[];
  recurring_monthly_expenses: MoneyAmount[];
  active_count: number;
  pending_count: number;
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

export const GOAL_STATUS_LABELS: Record<string, string> = {
  on_track: 'En ritmo',
  behind: 'Por detrás',
  reached: 'Alcanzado',
  no_target_date: 'Sin fecha objetivo',
  funded: 'Completo',
  depleted: 'Por reponer',
  paused: 'En pausa',
  completed: 'Completado',
  archived: 'Archivado',
};

export function isOpen(status: OccurrenceStatus): boolean {
  return status === 'scheduled' || status === 'pending';
}

// ── Budgets ────────────────────────────────────────────────────

export interface Budget {
  id: string;
  owner_id: string | null;
  currency: string;
  start_date: string;
  end_date: string;
  editable: boolean;
  budgeted_spending: string | null;
  expected_income: string | null;
  actual_spending: string;
  actual_income: string;
  allocated_spending: string;
  available_to_allocate: string;
  available_to_spend: string;
  total_rolled_over: string;
}

export interface BudgetAllocation {
  id: string;
  category_id: string | null;
  name: string;
  currency: string;
  allocated: string;
  actual: string;
  rolled_over: string;
  rollover_enabled: boolean;
}

// ── Goals ──────────────────────────────────────────────────────

export interface Goal {
  id: string;
  name: string;
  currency: string;
  kind: string;
  state: string;
  status: string;
  target_amount: string;
  target_date: string | null;
  balance: string;
  consumed_amount: string;
  progress_percent: number | string | null;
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
    return this.api.action('confirm_scheduled_date', { scheduled_payment_id: paymentId, scheduled_date: date });
  }

  skipOccurrence(paymentId: string, date: string): Promise<unknown> {
    return this.api.action('skip_scheduled_date', { scheduled_payment_id: paymentId, scheduled_date: date });
  }

  budgets(): Promise<Budget[]> {
    return this.all<Budget>('list_budgets');
  }

  budget(id: string): Promise<Budget> {
    return this.api.action('get_budget', { budget_id: id });
  }

  createBudget(month: Date, household = false): Promise<Budget> {
    return this.api.action('create_budget', { month: isoDate(monthStart(month)), household });
  }

  allocations(budgetId: string): Promise<BudgetAllocation[]> {
    return this.all<BudgetAllocation>('list_budget_allocations', { budget_id: budgetId });
  }

  updateAllocation(budgetId: string, allocationId: string, amount: string): Promise<unknown> {
    return this.api.action('update_budget_allocation', {
      budget_id: budgetId,
      budget_category_id: allocationId,
      amount,
    });
  }

  updateBudget(budgetId: string, changes: { budgeted_spending?: string; expected_income?: string }): Promise<unknown> {
    return this.api.action('update_budget', { budget_id: budgetId, ...changes });
  }

  goals(): Promise<Goal[]> {
    return this.all<Goal>('list_goals');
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
