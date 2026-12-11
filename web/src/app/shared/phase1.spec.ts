import { dayLabel, formatMoney, normalizeAmount, toDecimal } from '../core/format';
import { type Category, type Transaction, categoryOptions, groupByDay } from '../core/transactions';
import { chartPath } from './balance-chart';
import { operationOf } from './pills';
import { contributionName } from './transaction-drawer-model';
import { periodRange } from '../core/transaction-filters';

function tx(id: string, date: string, cents: number, extra: Partial<Transaction> = {}): Transaction {
  return {
    id,
    date,
    amount: '',
    amount_cents: Math.abs(cents),
    signed_amount_cents: cents,
    currency: 'EUR',
    name: id,
    notes: null,
    classification: cents > 0 ? 'income' : 'expense',
    kind: 'standard',
    excluded: false,
    shared_expense: false,
    editable_fields: [],
    account: { id: 'a', name: 'Cuenta', account_type: 'depository' },
    category: null,
    merchant: null,
    tags: [],
    transfer: null,
    counterparty_owner: null,
    ...extra,
  };
}

describe('groupByDay', () => {
  it('groups by date and nets the day without transfers or excluded entries', () => {
    const groups = groupByDay([
      tx('salary', '2026-11-30', 250000),
      tx('coffee', '2026-11-30', -350),
      tx('move', '2026-11-30', -10000, { transfer: { id: 't', amount: '', currency: 'EUR' } }),
      tx('rent', '2026-11-29', -90000),
    ]);
    expect(groups.map((g) => g.date)).toEqual(['2026-11-30', '2026-11-29']);
    expect(groups[0].transactions.length).toBe(3);
    expect(groups[0].totals).toEqual([{ currency: 'EUR', cents: 249650 }]);
  });
});

describe('categoryOptions', () => {
  it('lists subcategories right after their parent', () => {
    const category = (id: string, parent?: string): Category => ({
      id,
      name: id,
      color: null,
      icon: null,
      parent: parent ? { id: parent, name: parent } : null,
      subcategories_count: 0,
    });
    const options = categoryOptions([category('Casa'), category('Comida'), category('Luz', 'Casa')]);
    expect(options.map((o) => `${o.depth}:${o.category.id}`)).toEqual(['0:Casa', '1:Luz', '0:Comida']);
  });
});

describe('amounts', () => {
  it('accepts Spanish and plain decimal input', () => {
    expect(normalizeAmount('1.234,56')).toBe('1234.56');
    expect(normalizeAmount('1234,5')).toBe('1234.5');
    expect(normalizeAmount('1,234.56')).toBe('1234.56');
    expect(normalizeAmount(' 12 € ')).toBe('12');
    expect(() => normalizeAmount('doce')).toThrow();
  });

  it('turns minor units into an editable decimal', () => {
    expect(toDecimal(-123456, 'EUR')).toBe('1234.56');
    expect(toDecimal(500, 'JPY')).toBe('500');
  });

  it('formats signed money in Spanish', () => {
    expect(formatMoney(-350, 'EUR', { sign: true }).replace(/\s/g, ' ')).toBe('-3,50 €');
  });
});

describe('dates', () => {
  const today = new Date(2026, 10, 30);
  it('labels recent days', () => {
    expect(dayLabel('2026-11-30', today)).toBe('Hoy');
    expect(dayLabel('2026-11-29', today)).toBe('Ayer');
    expect(dayLabel('2025-01-02', today)).toContain('2025');
  });

  it('computes period ranges', () => {
    const range = (period: Parameters<typeof periodRange>[0]['period']) => periodRange({ period, from: '', to: '' }, today);
    expect(range('month')).toEqual({ start: '2026-11-01' });
    expect(range('30d')).toEqual({ start: '2026-11-01' });
    expect(range('year')).toEqual({ start: '2026-01-01' });
    expect(range('last_month')).toEqual({ start: '2026-10-01', end: '2026-10-31' });
    expect(range('last_year')).toEqual({ start: '2025-01-01', end: '2025-12-31' });
    expect(range('all')).toEqual({});
  });
});

describe('chartPath', () => {
  it('spans the full width and inverts the y axis', () => {
    const path = chartPath([
      { date: '2026-11-01', cents: 0 },
      { date: '2026-11-02', cents: 100 },
    ]);
    expect(path.x).toEqual([0, 800]);
    expect(path.y[0]).toBeGreaterThan(path.y[1]);
    expect(path.line.startsWith('M0.0,')).toBe(true);
  });
});

describe('operationOf', () => {
  it('shows loan interest and household contributions instead of a category', () => {
    expect(operationOf(tx('i', '2026-12-12', -12000, { kind: 'loan_interest', locked_by: 'loan_contract' }))).toBe('loan_interest');
    expect(operationOf(tx('c', '2026-12-02', 30000, { locked_by: 'household_contribution' }))).toBe('household_contribution');
    expect(operationOf(tx('s', '2026-12-02', 30000, { locked_by: 'scheduled', household_contribution: true }))).toBe('household_contribution');
    expect(operationOf(tx('v', '2026-12-02', 100, { native_operation: 'valuation' }))).toBe('valuation');
    expect(operationOf(tx('e', '2026-12-02', -100))).toBeNull();
  });
});

describe('contributionName', () => {
  it('names a contribution after the contributor, as Relay does', () => {
    const me = { id: 'u1', first_name: 'Esteban ', last_name: 'Méndez', email: 'e@example.com' };
    expect(contributionName({ user_id: 'u1', name: 'Esteban Méndez' }, me)).toBe('Aportación · Esteban');
    expect(contributionName({ user_id: 'u1', name: 'x' }, { ...me, first_name: null, last_name: null })).toBe('Aportación · e');
    expect(contributionName({ user_id: 'u2', name: 'Daniel Pérez' }, me)).toBe('Aportación · Daniel');
  });
});
