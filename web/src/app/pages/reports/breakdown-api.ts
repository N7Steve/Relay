import { Injectable, inject } from '@angular/core';
import { Api } from '../../core/api';
import { isoDate } from '../../core/format';
import type { ReportPeriod } from '../../core/reports';

export type BreakdownType = 'income' | 'expense' | 'transfer';
export type BreakdownSort = 'amount' | 'count';

export interface BreakdownEntry {
  entry_id: string;
  date: string;
  name: string;
  amount: string;
  account_name: string;
  merchant_name: string | null;
}

export interface BreakdownSubcategory {
  category_id: string;
  name: string;
  color: string | null;
  icon: string | null;
  total: string;
  count: number;
  entries: BreakdownEntry[];
}

export interface BreakdownGroup {
  key: string;
  type: BreakdownType;
  category_id: string | null;
  name: string;
  color: string | null;
  icon: string | null;
  total: string;
  count: number;
  transfer: {
    from: { account_id: string; name: string };
    to: { account_id: string; name: string };
    direction: 'in' | 'out';
  } | null;
  subcategories: BreakdownSubcategory[];
}

export interface TransactionsBreakdown {
  currency: string;
  period: { start_date: string; end_date: string };
  groups: BreakdownGroup[];
  totals: Record<BreakdownType, string>;
  valuations: { account_id: string; name: string; amount: { amount: string; currency: string } }[];
  /** The user's share of their household accounts' expenses, never part of groups or totals (null outside households). */
  household_expenses?: HouseholdExpenses | null;
}

/** A top-level category of household expenses: the user's share and the whole household's amount. */
export interface HouseholdExpenseCategory {
  key: string;
  category_id: string | null;
  name: string;
  color: string | null;
  icon: string | null;
  total: string;
  household_total: string;
  /** Household accounts the category's expenses come from. */
  account_ids: string[];
  count?: number;
  subcategories?: Omit<BreakdownSubcategory, 'entries'>[];
}

export interface HouseholdExpenses {
  total: string;
  household_total: string;
  accounts: { account_id: string; name: string }[];
  categories: HouseholdExpenseCategory[];
}

/** One movement behind a breakdown row (get_transactions_breakdown_entries). */
export interface BreakdownMovement {
  entry_id: string;
  transaction_id: string | null;
  entryable_type: 'Transaction' | 'Trade' | string;
  date: string;
  name: string;
  amount: string;
  account: { id: string; name: string };
  merchant: { id: string; name: string; logo_url: string | null } | null;
  category: { id: string; name: string; color: string | null; icon: string | null } | null;
  shared_expense: boolean;
}

export interface BreakdownMovements {
  currency: string;
  count: number;
  total: string;
  truncated: boolean;
  entries: BreakdownMovement[];
}

/** The row whose movements are listed: a group, or one of its subcategories. */
export interface BreakdownRowRef {
  groupKey: string;
  type: BreakdownType | 'household';
  subcategoryId?: string | null;
}

/** export_transactions_breakdown result: the CSV text and the file name to save it as. */
export interface BreakdownCsv {
  filename: string;
  csv: string;
  content_type: string;
}

export interface BreakdownOptions {
  sortBy?: BreakdownSort;
  sortDirection?: 'asc' | 'desc';
  adjustSharedExpenses?: boolean;
}

export const BREAKDOWN_SECTIONS: { type: BreakdownType; title: string; icon: string; tone: string }[] = [
  { type: 'income', title: 'Ingresos', icon: 'trending-up', tone: 'var(--amount-in)' },
  { type: 'expense', title: 'Gastos', icon: 'trending-down', tone: 'var(--amount-out)' },
  { type: 'transfer', title: 'Transferencias fuera de tus finanzas', icon: 'arrow-right-left', tone: 'var(--text-secondary)' },
];

/** Spanish names for the server's built-in buckets (uncategorized, trades without category). */
const BUILT_IN_NAMES: Record<string, string> = { uncategorized: 'Sin categoría', other_investments: 'Otras inversiones' };

export function groupLabel(group: Pick<BreakdownGroup, 'key' | 'name'>): string {
  return BUILT_IN_NAMES[group.key] ?? group.name;
}

export function movementsLabel(count: number): string {
  return `${count.toLocaleString('es-ES')} ${count === 1 ? 'movimiento' : 'movimientos'}`;
}

/** Share of a total as "12,3 %", like the classic table (one decimal). */
export function shareOf(value: string, total: string): string {
  const base = Number(total);
  const ratio = base > 0 ? (Number(value) / base) * 100 : 0;
  return `${ratio.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
}

/**
 * URL of the CSV feed that Google Sheets reads with IMPORTDATA. Only that
 * endpoint accepts an API key in the query string, and the key is never
 * filled in here: the user appends their own. WebFrontend lets the path reach
 * Rails on the web port, so the feed lives on Relay web's own origin.
 */
export function sheetsFeedUrl(period: Pick<ReportPeriod, 'type' | 'start' | 'end'>, place: Pick<Location, 'protocol' | 'host'> = window.location): string {
  const query = new URLSearchParams({ period_type: period.type, start_date: isoDate(period.start), end_date: isoDate(period.end) });
  return `${place.protocol}//${place.host}/reports/export_transactions.csv?${query.toString()}`;
}

/** Transactions breakdown operations (Reports::TransactionsBreakdown). */
@Injectable({ providedIn: 'root' })
export class BreakdownApi {
  private readonly api = inject(Api);

  breakdown(period: Pick<ReportPeriod, 'start' | 'end'>, options: BreakdownOptions = {}): Promise<TransactionsBreakdown> {
    return this.api.action('get_transactions_breakdown', {
      start_date: isoDate(period.start),
      end_date: isoDate(period.end),
      sort_by: options.sortBy,
      sort_direction: options.sortDirection,
      adjust_shared_expenses: options.adjustSharedExpenses || undefined,
    });
  }

  movements(period: Pick<ReportPeriod, 'start' | 'end'>, row: BreakdownRowRef, adjustSharedExpenses = false): Promise<BreakdownMovements> {
    return this.api.action('get_transactions_breakdown_entries', {
      start_date: isoDate(period.start),
      end_date: isoDate(period.end),
      group_key: row.groupKey,
      type: row.type,
      subcategory_id: row.subcategoryId || undefined,
      adjust_shared_expenses: adjustSharedExpenses || undefined,
    });
  }

  /** The breakdown CSV (export_transactions_breakdown), the same file classic Relay downloads. */
  exportCsv(period: Pick<ReportPeriod, 'start' | 'end'>): Promise<BreakdownCsv> {
    return this.api.action('export_transactions_breakdown', { start_date: isoDate(period.start), end_date: isoDate(period.end) });
  }
}
