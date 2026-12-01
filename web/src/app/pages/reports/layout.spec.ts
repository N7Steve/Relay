import { mergeOrder, moveItem } from '../../shared/section-order';
import { fullRowWidgets } from '../home-layout';
import type { BreakdownGroup } from './breakdown-api';
import { marketBars } from './breakdown-market';
import { transferBlocks } from './breakdown-transfers';
import { DEFAULT_REPORT_ORDER, reportOrderFromStored, reportOrderToStored } from './reports-layout';

describe('section order', () => {
  it('completes a saved order with new keys after their default predecessor', () => {
    expect(mergeOrder(['c', 'a'], ['a', 'b', 'c', 'd'])).toEqual(['c', 'd', 'a', 'b']);
    expect(mergeOrder([], ['a', 'b'])).toEqual(['a', 'b']);
    expect(mergeOrder(['b', 'b'], ['a', 'b'])).toEqual(['a', 'b']);
  });

  it('moves one item', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });
});

describe('report section order shared with classic', () => {
  it('uses the default order without a preference', () => {
    expect(reportOrderFromStored([])).toEqual(DEFAULT_REPORT_ORDER);
  });

  it('reads classic keys and places web-only sections after their default predecessor', () => {
    const order = reportOrderFromStored(['net_worth', 'trends_insights', 'roboadvisor_performance', 'investment_flows', 'household', 'transactions_breakdown']);
    expect(order).toEqual(['flow', 'trend', 'networth', 'months', 'investments', 'household', 'breakdown', 'merchants', 'tags']);
  });

  it('writes classic keys, both investment sections together and unknown keys in place', () => {
    const stored = reportOrderToStored(['networth', 'flow', 'investments', 'months', 'trend', 'breakdown', 'merchants', 'tags', 'household'], [
      'net_worth',
      'future_section',
      'trends_insights',
    ]);
    expect(stored).toEqual([
      'net_worth',
      'future_section',
      'cash_flow',
      'roboadvisor_performance',
      'investment_flows',
      'trends_insights',
      'spending_trend',
      'transactions_breakdown',
      'merchants',
      'tags',
      'household',
    ]);
    expect(reportOrderFromStored(stored)).toEqual(['networth', 'flow', 'investments', 'months', 'trend', 'breakdown', 'merchants', 'tags', 'household']);
  });
});

describe('home grid rows', () => {
  it('gives a lone half-width widget the full row', () => {
    expect([...fullRowWidgets(['networth', 'pace', 'categories', 'upcoming', 'activity'])].sort()).toEqual(['activity', 'networth', 'upcoming']);
    expect([...fullRowWidgets(['pace', 'categories'])]).toEqual([]);
    expect([...fullRowWidgets(['pace'])]).toEqual(['pace']);
  });
});

describe('transfers outside your finances', () => {
  const group = (key: string, direction: 'in' | 'out' | null, total: string, count: number): BreakdownGroup => ({
    key,
    type: 'transfer',
    category_id: null,
    name: 'Transfer',
    color: null,
    icon: null,
    total,
    count,
    transfer: direction
      ? { from: { account_id: 'a', name: direction === 'out' ? 'Nómina' : 'Cuenta de Ana' }, to: { account_id: 'b', name: direction === 'out' ? 'Cuenta de Ana' : 'Nómina' }, direction }
      : null,
    subcategories: [],
  });

  it('splits sent and received money by outside account, largest first', () => {
    const blocks = transferBlocks([group('t1', 'out', '100', 2), group('t2', 'in', '30', 1), group('t3', 'out', '250', 3), group('transfer_fallback', null, '5', 1)]);
    expect(blocks.map((block) => block.direction)).toEqual(['out', 'in', 'other']);
    expect(blocks[0].rows.map((row) => row.group.key)).toEqual(['t3', 't1']);
    expect(blocks[0].total).toBe(350);
    expect(blocks[0].count).toBe(5);
    expect(blocks[0].rows[0].counterpart).toBe('Cuenta de Ana');
    expect(blocks[0].rows[0].own).toBe('Nómina');
    expect(blocks[1].rows[0].counterpart).toBe('Cuenta de Ana');
    expect(blocks[1].rows[0].own).toBe('Nómina');
    expect(blocks[2].rows[0].own).toBeNull();
  });
});

describe('market movements', () => {
  const row = (id: string, amount: string) => ({ account_id: id, name: id, amount: { amount, currency: 'EUR' } });

  it('places the zero axis so gains and losses share one scale', () => {
    const chart = marketBars([row('a', '-100'), row('b', '300'), row('c', '50')]);
    expect(chart.axis).toBe(25);
    expect(chart.bars.map((bar) => bar.account_id)).toEqual(['b', 'c', 'a']);
    expect([chart.bars[0].left, chart.bars[0].width]).toEqual([25, 75]);
    expect([chart.bars[2].left, chart.bars[2].width]).toEqual([0, 25]);
    expect(chart.gains).toBe(350);
    expect(chart.losses).toBe(-100);
  });

  it('uses the whole width when every portfolio gained', () => {
    const chart = marketBars([row('a', '10'), row('b', '20')]);
    expect(chart.axis).toBe(0);
    expect(chart.bars[0].width).toBe(100);
  });
});
