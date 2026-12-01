import { type EditableField, type Transaction, isSplitParent } from '../core/transactions';
import {
  applyBulkAttributes,
  canBulkDelete,
  canBulkEdit,
  nextTagIds,
  partition,
  selectionState,
  tagUpdateGroups,
  toggleIds,
} from './bulk-actions';
import { initialDrafts, splitParts, splitRemainder } from './transaction-split';

const WRITABLE: EditableField[] = ['notes', 'tag_ids', 'merchant_id', 'category_id', 'name', 'date', 'amount', 'shared_expense'];

function tx(id: string, extra: Partial<Transaction> = {}): Transaction {
  return {
    id,
    date: '2026-11-30',
    amount: '',
    amount_cents: 1000,
    signed_amount_cents: -1000,
    currency: 'EUR',
    name: id,
    notes: null,
    classification: 'expense',
    kind: 'standard',
    excluded: false,
    shared_expense: false,
    editable_fields: WRITABLE,
    account: { id: 'a', name: 'Cuenta', account_type: 'depository' },
    category: null,
    merchant: null,
    tags: [],
    transfer: null,
    counterparty_owner: null,
    ...extra,
  };
}

const tag = (id: string) => ({ id, name: id, color: null });

describe('bulk eligibility', () => {
  it('edits writable plain movements only', () => {
    expect(canBulkEdit(tx('a'), 'category_id')).toBe(true);
    expect(canBulkEdit(tx('shared', { editable_fields: ['notes', 'tag_ids', 'merchant_id', 'category_id'] }), 'category_id')).toBe(false);
    expect(canBulkEdit(tx('child', { editable_fields: [] }), 'notes')).toBe(false);
    expect(canBulkEdit(tx('move', { transfer: { id: 't', amount: '', currency: 'EUR' } }), 'notes')).toBe(false);
    expect(canBulkEdit(tx('valuation', { native_operation: 'valuation', editable_fields: ['notes'] }), 'notes')).toBe(false);
  });

  it('recognises split parents by their locked amount and date', () => {
    const parent = tx('parent', { editable_fields: ['notes', 'tag_ids', 'merchant_id', 'category_id', 'name'] });
    expect(isSplitParent(parent)).toBe(true);
    expect(isSplitParent(tx('plain'))).toBe(false);
    expect(canBulkEdit(parent, 'notes')).toBe(false);
  });

  it('deletes transfers only when the other account is writable too', () => {
    const transfer = tx('move', { transfer: { id: 't', amount: '', currency: 'EUR', other_account: { id: 'b', name: 'B', account_type: 'depository' } } });
    expect(canBulkDelete(transfer, (id) => id !== 'b')).toBe(false);
    expect(canBulkDelete(transfer, () => true)).toBe(true);
    expect(canBulkDelete(tx('child', { editable_fields: [] }))).toBe(false);
    expect(canBulkDelete(tx('instalment', { deletable: false, locked_by: 'loan_contract' }))).toBe(false);
  });

  it('partitions rows', () => {
    expect(partition([1, 2, 3, 4], (n) => n % 2 === 0)).toEqual({ eligible: [2, 4], skipped: [1, 3] });
  });
});

describe('bulk tags', () => {
  it('adds, removes or replaces', () => {
    expect(nextTagIds(['a'], ['b'], 'add')).toEqual(['a', 'b']);
    expect(nextTagIds(['a', 'b'], ['b'], 'remove')).toEqual(['a']);
    expect(nextTagIds(['a'], ['b', 'b'], 'replace')).toEqual(['b']);
  });

  it('groups movements by the tags they end with and skips unchanged ones', () => {
    const groups = tagUpdateGroups(
      [tx('1', { tags: [tag('a')] }), tx('2', { tags: [] }), tx('3', { tags: [tag('a'), tag('b')] }), tx('4', { tags: [tag('b'), tag('a')] })],
      ['b'],
      'add',
    );
    expect(groups).toEqual([{ tagIds: ['a', 'b'], ids: ['1'] }, { tagIds: ['b'], ids: ['2'] }]);
  });
});

describe('selection', () => {
  it('toggles ids and reports a group state', () => {
    const selected = toggleIds(new Set(['a']), ['b', 'c'], true);
    expect([...selected]).toEqual(['a', 'b', 'c']);
    expect(selectionState(selected, ['a', 'b'])).toBe('all');
    expect(selectionState(toggleIds(selected, ['a'], false), ['a', 'b'])).toBe('some');
    expect(selectionState(new Set(), ['a'])).toBe('none');
  });
});

describe('applyBulkAttributes', () => {
  it('patches the row from the loaded references', () => {
    const next = applyBulkAttributes(
      tx('a', { tags: [tag('old')] }),
      { category_id: 'c', merchant_id: null, tag_ids: ['old', 'new'], notes: '' },
      {
        categories: [{ id: 'c', name: 'Comida', color: '#f00', icon: 'utensils', parent: null, subcategories_count: 0 }],
        merchants: [],
        tags: [tag('new')],
      },
    );
    expect(next.category).toEqual({ id: 'c', name: 'Comida', color: '#f00', icon: 'utensils' });
    expect(next.merchant).toBeNull();
    expect(next.tags.map((item) => item.id)).toEqual(['old', 'new']);
    expect(next.notes).toBeNull();
  });
});

describe('split parts', () => {
  it('starts from the movement and tracks what is left', () => {
    const drafts = initialDrafts(tx('Compra', { amount_cents: 5000 }));
    expect(drafts[0].amount).toBe('50,00');
    expect(splitRemainder({ amount_cents: 5000, currency: 'EUR' }, [{ name: 'x', amount: '30', categoryId: null }])).toBe(2000);
  });

  it('builds parts in the ledger sign and checks the total', () => {
    const expense = { amount_cents: 5000, signed_amount_cents: -5000, currency: 'EUR' };
    expect(
      splitParts(expense, [
        { name: 'Comida', amount: '30,5', categoryId: 'c' },
        { name: 'Casa', amount: '19.50', categoryId: null },
      ]),
    ).toEqual([
      { name: 'Comida', amount: '30.50', category_id: 'c' },
      { name: 'Casa', amount: '19.50', category_id: null },
    ]);
    const income = { ...expense, signed_amount_cents: 5000 };
    expect(splitParts(income, [{ name: 'a', amount: '25', categoryId: null }, { name: 'b', amount: '25', categoryId: null }])[0].amount).toBe('-25.00');
    expect(() => splitParts(expense, [{ name: 'a', amount: '10', categoryId: null }, { name: 'b', amount: '10', categoryId: null }])).toThrow(
      'Las partes deben sumar',
    );
    expect(() => splitParts(expense, [{ name: 'a', amount: '50', categoryId: null }])).toThrow('al menos dos');
  });
});
