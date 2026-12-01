import type { Params } from '@angular/router';
import type { QueryParams } from './api';
import { isoDate, normalizeAmount } from './format';
import type { Category } from './transactions';

export type TransactionType = 'expense' | 'income' | 'transfer';

export type DatePreset = 'all' | 'month' | 'last_month' | '30d' | '90d' | 'year' | 'last_year' | 'custom';

/** Category filter value for transactions without a category (understood by /api/v1/transactions). */
export const UNCATEGORIZED = 'uncategorized';

/** Every filter of a transaction list; each list combines them all (AND), values within one filter add up (OR). */
export interface TransactionFilters {
  search: string;
  types: TransactionType[];
  categoryIds: string[];
  tagIds: string[];
  merchantIds: string[];
  accountIds: string[];
  period: DatePreset;
  /** Custom period bounds (ISO dates); either may be empty. */
  from: string;
  to: string;
  /** Size of the movement in the account's currency, whatever its direction ("" = no bound). */
  minAmount: string;
  maxAmount: string;
}

export const TYPE_OPTIONS: { value: TransactionType; label: string; icon: string; tone: string }[] = [
  { value: 'expense', label: 'Gastos', icon: 'arrow-up-right', tone: 'var(--amount-out)' },
  { value: 'income', label: 'Ingresos', icon: 'arrow-down-left', tone: 'var(--amount-in)' },
  { value: 'transfer', label: 'Transferencias', icon: 'arrow-right-left', tone: 'var(--color-blue-500)' },
];

export const DATE_PRESETS: { value: DatePreset; label: string }[] = [
  { value: 'all', label: 'Cualquier fecha' },
  { value: 'month', label: 'Este mes' },
  { value: 'last_month', label: 'Mes pasado' },
  { value: '30d', label: 'Últimos 30 días' },
  { value: '90d', label: 'Últimos 90 días' },
  { value: 'year', label: 'Este año' },
  { value: 'last_year', label: 'Año pasado' },
  { value: 'custom', label: 'Personalizado' },
];

export function emptyFilters(): TransactionFilters {
  return {
    search: '',
    types: [],
    categoryIds: [],
    tagIds: [],
    merchantIds: [],
    accountIds: [],
    period: 'all',
    from: '',
    to: '',
    minAmount: '',
    maxAmount: '',
  };
}

/** Date bounds of a period, both inclusive; undefined means open. */
export function periodRange(filters: Pick<TransactionFilters, 'period' | 'from' | 'to'>, today = new Date()): { start?: string; end?: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  const back = (days: number) => isoDate(new Date(y, m, today.getDate() - days));
  switch (filters.period) {
    case 'month':
      return { start: isoDate(new Date(y, m, 1)) };
    case 'last_month':
      return { start: isoDate(new Date(y, m - 1, 1)), end: isoDate(new Date(y, m, 0)) };
    case '30d':
      return { start: back(29) };
    case '90d':
      return { start: back(89) };
    case 'year':
      return { start: isoDate(new Date(y, 0, 1)) };
    case 'last_year':
      return { start: isoDate(new Date(y - 1, 0, 1)), end: isoDate(new Date(y - 1, 11, 31)) };
    case 'custom':
      return { start: filters.from || undefined, end: filters.to || undefined };
    default:
      return {};
  }
}

/** An amount bound as the API expects it ("1.234,5" → "1234.5"); "" when empty or not a number. */
export function filterAmount(value: string): string {
  if (!value.trim()) return '';
  try {
    return normalizeAmount(value);
  } catch {
    return '';
  }
}

/** Number of filters in use (the search box is counted apart). */
export function activeFilterCount(filters: TransactionFilters): number {
  return (
    Number(filters.types.length > 0) +
    Number(filters.categoryIds.length > 0) +
    Number(filters.tagIds.length > 0) +
    Number(filters.merchantIds.length > 0) +
    Number(filters.accountIds.length > 0) +
    Number(filters.period !== 'all' && (filters.period !== 'custom' || !!filters.from || !!filters.to)) +
    Number(!!filterAmount(filters.minAmount) || !!filterAmount(filters.maxAmount))
  );
}

/** A parent category also selects its subcategories, as in classic Relay. */
export function expandCategoryIds(ids: readonly string[], categories: readonly Category[]): string[] {
  const result = new Set(ids);
  for (const category of categories) {
    if (category.parent && result.has(category.parent.id)) result.add(category.id);
  }
  return [...result];
}

/** Query of GET /api/v1/transactions for these filters (plus the fixed account of an account page). */
export function filtersToQuery(
  filters: TransactionFilters,
  categories: readonly Category[],
  options: { accountId?: string; today?: Date } = {},
): QueryParams {
  const { start, end } = periodRange(filters, options.today);
  const accountIds = options.accountId ? [] : filters.accountIds;
  // All three types together are no filter at all.
  const types = filters.types.length === TYPE_OPTIONS.length ? [] : filters.types;
  return {
    account_id: options.accountId,
    account_ids: accountIds.length ? accountIds : undefined,
    search: filters.search.trim() || undefined,
    types: types.length ? types : undefined,
    category_ids: filters.categoryIds.length ? expandCategoryIds(filters.categoryIds, categories) : undefined,
    tag_ids: filters.tagIds.length ? filters.tagIds : undefined,
    merchant_ids: filters.merchantIds.length ? filters.merchantIds : undefined,
    start_date: start,
    end_date: end,
    min_absolute_amount: filterAmount(filters.minAmount) || undefined,
    max_absolute_amount: filterAmount(filters.maxAmount) || undefined,
  };
}

const LIST_KEYS = { types: 'type', categoryIds: 'category', tagIds: 'tag', merchantIds: 'merchant', accountIds: 'account' } as const;

/** Filters as short URL query params (`?merchant=…&from=…`), so a filtered list can be linked to. */
export function filtersToParams(filters: TransactionFilters): Params {
  const params: Params = {};
  if (filters.search.trim()) params['q'] = filters.search.trim();
  for (const [field, key] of Object.entries(LIST_KEYS) as [keyof typeof LIST_KEYS, string][]) {
    if (filters[field].length) params[key] = filters[field].join(',');
  }
  if (filters.period === 'custom') {
    if (filters.from) params['from'] = filters.from;
    if (filters.to) params['to'] = filters.to;
  } else if (filters.period !== 'all') {
    params['period'] = filters.period;
  }
  if (filterAmount(filters.minAmount)) params['min'] = filterAmount(filters.minAmount);
  if (filterAmount(filters.maxAmount)) params['max'] = filterAmount(filters.maxAmount);
  return params;
}

/** Reads `filtersToParams` back; unknown values are ignored. */
export function filtersFromParams(params: Params): TransactionFilters {
  const filters = emptyFilters();
  const list = (key: string): string[] => (typeof params[key] === 'string' ? (params[key] as string).split(',').filter(Boolean) : []);
  filters.search = typeof params['q'] === 'string' ? params['q'] : '';
  filters.types = list('type').filter((value): value is TransactionType => TYPE_OPTIONS.some((option) => option.value === value));
  filters.categoryIds = list('category');
  filters.tagIds = list('tag');
  filters.merchantIds = list('merchant');
  filters.accountIds = list('account');
  const date = (key: string) => (typeof params[key] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params[key]) ? (params[key] as string) : '');
  filters.from = date('from');
  filters.to = date('to');
  const period = params['period'];
  if (filters.from || filters.to) filters.period = 'custom';
  else if (DATE_PRESETS.some((preset) => preset.value === period && period !== 'custom')) filters.period = period as DatePreset;
  filters.minAmount = typeof params['min'] === 'string' ? filterAmount(params['min']) : '';
  filters.maxAmount = typeof params['max'] === 'string' ? filterAmount(params['max']) : '';
  return filters;
}

/** Same filters, as their URL params tell them. */
export function sameFilters(a: TransactionFilters, b: TransactionFilters): boolean {
  const key = (filters: TransactionFilters) => {
    const params = filtersToParams(filters);
    return JSON.stringify(Object.keys(params).sort().map((name) => [name, params[name]]));
  };
  return key(a) === key(b);
}
