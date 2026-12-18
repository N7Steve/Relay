import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import type { MoneyAmount } from './planning';

export interface OverviewMonth {
  /** Calendar month the family period is named after (YYYY-MM-01). */
  month: string;
  start_date: string;
  end_date: string;
  partial: boolean;
  income: string;
  expenses: string;
  net_savings: string;
  savings_rate: string | null;
}

export interface FinancialOverview {
  as_of: string;
  currency: string;
  current_month: {
    period: { start_date: string; end_date: string };
    income: MoneyAmount;
    expenses: MoneyAmount;
    adjusted_expenses: MoneyAmount;
    net_savings: MoneyAmount;
    adjusted_savings: MoneyAmount;
    savings_rate: string | null;
    adjusted_savings_rate: string | null;
    income_change_percent: string | null;
    expense_change_percent: string | null;
  };
  recent_months: OverviewMonth[];
  top_expense_categories: { category_id: string | null; name: string; amount: string; weight: string }[];
  investments: {
    portfolio_value: MoneyAmount;
    cash: MoneyAmount;
    holdings: MoneyAmount;
    unrealized_gains: MoneyAmount;
  } | null;
  agenda: {
    month: string;
    remaining_expenses: MoneyAmount[];
    recurring_monthly_expenses: MoneyAmount[];
    active_count: number;
    pending_count: number;
  } | null;
  households: {
    account_id: string;
    account_name: string;
    currency: string;
    my_share: string;
    contributed: string;
    withdrawn: string;
    balance: string;
  }[];
}

/** The executive snapshot behind the home dashboard (get_financial_overview). */
@Injectable({ providedIn: 'root' })
export class Overview {
  private readonly api = inject(Api);

  load(months = 6): Promise<FinancialOverview> {
    return this.api.action('get_financial_overview', { months });
  }
}

/** Percentage change as text with its direction ("+12,9 %"). */
export function percentChange(value: string | null | undefined): { text: string; direction: 'up' | 'down' | 'flat' } | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const text = `${number > 0 ? '+' : ''}${number.toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  return { text, direction: number > 0 ? 'up' : number < 0 ? 'down' : 'flat' };
}
