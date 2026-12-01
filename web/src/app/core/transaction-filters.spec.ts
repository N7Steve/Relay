import { describe, expect, it } from 'vitest';
import { niceTicks, trimLeadingFlat } from '../shared/balance-chart';
import { isRealMovement } from '../pages/home';
import { groupDisplayTotal, groupTotal } from './finance';
import { CSV_HEADERS, transactionsCsv } from './transaction-csv';
import {
  UNCATEGORIZED,
  activeFilterCount,
  emptyFilters,
  filterAmount,
  filtersFromParams,
  filtersToParams,
  filtersToQuery,
  sameFilters,
} from './transaction-filters';
import type { Category, Transaction } from './transactions';

const today = new Date(2026, 11, 1);

const categories: Category[] = [
  { id: 'food', name: 'Comida', color: '#f00', icon: 'utensils', parent: null, subcategories_count: 1 },
  { id: 'restaurants', name: 'Restaurantes', color: '#f00', icon: 'utensils', parent: { id: 'food', name: 'Comida' }, subcategories_count: 0 },
  { id: 'home', name: 'Casa', color: '#00f', icon: 'house', parent: null, subcategories_count: 0 },
];

describe('transaction filters', () => {
  it('reads amounts with comma or dot and ignores the rest', () => {
    expect(filterAmount('1.234,5')).toBe('1234.5');
    expect(filterAmount(' 20 € ')).toBe('20');
    expect(filterAmount('abc')).toBe('');
    expect(filterAmount('')).toBe('');
  });

  it('builds the API query, a parent category including its subcategories', () => {
    const filters = {
      ...emptyFilters(),
      search: ' café ',
      types: ['expense', 'transfer'] as const,
      categoryIds: ['food', UNCATEGORIZED],
      tagIds: ['t1'],
      merchantIds: ['m1', 'm2'],
      accountIds: ['a1'],
      period: 'last_month' as const,
      minAmount: '10,5',
      maxAmount: '',
    };
    expect(filtersToQuery({ ...filters, types: [...filters.types] }, categories, { today })).toEqual({
      account_id: undefined,
      account_ids: ['a1'],
      search: 'café',
      types: ['expense', 'transfer'],
      category_ids: ['food', UNCATEGORIZED, 'restaurants'],
      tag_ids: ['t1'],
      merchant_ids: ['m1', 'm2'],
      start_date: '2026-11-01',
      end_date: '2026-11-30',
      min_absolute_amount: '10.5',
      max_absolute_amount: undefined,
    });
  });

  it('drops the account filter on an account page and three types as no filter', () => {
    const query = filtersToQuery({ ...emptyFilters(), accountIds: ['a1'], types: ['expense', 'income', 'transfer'] }, categories, {
      accountId: 'a2',
    });
    expect(query['account_id']).toBe('a2');
    expect(query['account_ids']).toBeUndefined();
    expect(query['types']).toBeUndefined();
  });

  it('round-trips through URL params', () => {
    const filters = {
      ...emptyFilters(),
      search: 'bar',
      types: ['income' as const],
      merchantIds: ['m1'],
      tagIds: ['t1', 't2'],
      period: 'custom' as const,
      from: '2026-01-01',
      to: '2026-03-31',
      minAmount: '5',
      maxAmount: '50',
    };
    const params = filtersToParams(filters);
    expect(params).toEqual({ q: 'bar', type: 'income', tag: 't1,t2', merchant: 'm1', from: '2026-01-01', to: '2026-03-31', min: '5', max: '50' });
    expect(sameFilters(filtersFromParams(params), filters)).toBe(true);
    expect(filtersFromParams({ period: 'year', type: 'bogus' })).toEqual({ ...emptyFilters(), period: 'year' });
  });

  it('counts filters in use', () => {
    expect(activeFilterCount(emptyFilters())).toBe(0);
    expect(activeFilterCount({ ...emptyFilters(), period: 'custom' })).toBe(0);
    expect(activeFilterCount({ ...emptyFilters(), tagIds: ['a', 'b'], maxAmount: '9', period: 'month' })).toBe(3);
  });
});

describe('transactions CSV', () => {
  const row = (extra: Partial<Transaction>): Transaction => ({
    id: '1',
    date: '2026-11-30',
    amount: '12.5',
    amount_cents: 1250,
    signed_amount_cents: -1250,
    currency: 'EUR',
    name: 'Cena; amigos',
    notes: null,
    classification: 'expense',
    kind: 'standard',
    excluded: false,
    shared_expense: false,
    editable_fields: [],
    account: { id: 'a', name: 'Nómina', account_type: 'depository' },
    category: { id: 'restaurants', name: 'Restaurantes', color: null, icon: null },
    merchant: { id: 'm', name: 'Bar Pepe', logo_url: null },
    tags: [{ id: 't', name: 'Viaje', color: null }],
    transfer: null,
    counterparty_owner: null,
    ...extra,
  });

  it('writes one row per transaction with category and subcategory apart', () => {
    const csv = transactionsCsv([row({}), row({ id: '2', name: '=SUM(A1)', signed_amount_cents: 5000, classification: 'income', category: null, tags: [] })], categories);
    const lines = csv.replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toBe(CSV_HEADERS.join(';'));
    expect(lines[1]).toBe('2026-11-30;Nómina;"Cena; amigos";Bar Pepe;Comida;Restaurantes;Viaje;Gasto;-12,50;EUR;;;No');
    expect(lines[2]).toBe("2026-11-30;Nómina;'=SUM(A1);Bar Pepe;;;;Ingreso;50,00;EUR;;;No");
    expect(transactionsCsv([row({})], categories, 'standard').split('\r\n')[1]).toContain('Gasto,-12.50,EUR');
  });
});

describe('trimLeadingFlat', () => {
  const points = (values: number[]) => values.map((cents, index) => ({ date: `2026-01-${String(index + 1).padStart(2, '0')}`, cents }));

  it('starts the series just before its first change', () => {
    expect(trimLeadingFlat(points([0, 0, 0, 5, 7])).map((point) => point.cents)).toEqual([0, 5, 7]);
    expect(trimLeadingFlat(points([3, 4])).length).toBe(2);
  });

  it('keeps the last month of a series that never changes', () => {
    expect(trimLeadingFlat(points(new Array(40).fill(1).slice(0, 28))).length).toBe(28);
  });
});

describe('chart axis', () => {
  it('rounds ticks around the series', () => {
    expect(niceTicks(0, 1000)).toEqual([0, 250, 500, 750, 1000]);
    expect(niceTicks(1_234_500, 1_310_000)).toEqual([1_220_000, 1_240_000, 1_260_000, 1_280_000, 1_300_000, 1_320_000]);
    expect(niceTicks(500, 500).length).toBeGreaterThan(1);
  });
});

describe('home activity', () => {
  it('keeps only real income and expenses', () => {
    expect(isRealMovement({ kind: 'standard', native_operation: null, transfer: null })).toBe(true);
    expect(isRealMovement({ kind: 'investment_value_adjustment', native_operation: null, transfer: null })).toBe(false);
    expect(isRealMovement({ kind: 'standard', native_operation: 'valuation', transfer: null })).toBe(false);
    expect(isRealMovement({ kind: 'loan_interest', native_operation: null, transfer: null })).toBe(false);
  });
});

describe('sidebar group totals', () => {
  const account = (balance: number, extra: object = {}) => ({ id: String(balance), balance_cents: balance, currency: 'EUR', ...extra }) as never;
  it('shows debts left out of net worth and the household share', () => {
    const group = { type: 'loan', label: 'Préstamos', classification: 'liability', accounts: [account(15366510, { excluded_from_net_worth: true }), account(90000, { finance_share: 1 / 3 })] } as never;
    expect(groupDisplayTotal(group, 'EUR')).toBe(15366510 + 30000);
    expect(groupTotal(group, 'EUR')).toBe(30000);
  });
});
