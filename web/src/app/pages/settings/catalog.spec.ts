import { describe, expect, it } from 'vitest';
import { usageMap } from './catalog-shared';

describe('usageMap', () => {
  it('adds expense and income per category, keeping the expense weight', () => {
    const usage = usageMap(
      {
        currency: 'EUR',
        expenses: [{ category_id: 'food', amount: '120.5', weight: '60' }, { category_id: null, amount: '5' }],
        income: [{ category_id: 'food', amount: '10' }],
      },
      'category_id',
    );
    expect(usage.get('food')).toEqual({ expense: 12050, income: 1000, count: null, weight: 60 });
    expect(usage.size).toBe(1);
  });

  it('counts movements and weighs tags against the biggest one', () => {
    const usage = usageMap(
      {
        currency: 'EUR',
        expenses: [
          { tag_id: 'trip', amount: '200', transactions_count: 4 },
          { tag_id: 'work', amount: '50', transactions_count: 1 },
        ],
        income: [{ tag_id: 'work', amount: '50', transactions_count: 1 }],
      },
      'tag_id',
    );
    expect(usage.get('trip')).toMatchObject({ count: 4, weight: 100 });
    expect(usage.get('work')).toMatchObject({ expense: 5000, income: 5000, count: 2, weight: 50 });
  });

  it('gives subcategories their own figures from the category report', () => {
    const usage = usageMap(
      {
        currency: 'EUR',
        expenses: [{ category_id: 'home', amount: '300', weight: '30', subcategories: [{ category_id: 'power', amount: '120' }] }],
        income: [],
      },
      'category_id',
    );
    expect(usage.get('home')).toMatchObject({ expense: 30000, weight: 30 });
    expect(usage.get('power')).toMatchObject({ expense: 12000, income: 0 });
  });
});
