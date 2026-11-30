import { type Account, type AccountGroup, groupTotal } from '../core/finance';
import { rangeStart, trendTone } from '../pages/account-detail';
import { sparklinePath } from '../shared/sparkline';

function account(id: string, cents: number, extra: Partial<Account> = {}): Account {
  return {
    id,
    name: id,
    balance: '',
    balance_cents: cents,
    currency: 'EUR',
    classification: 'asset',
    account_type: 'loan',
    subtype: null,
    status: 'active',
    institution_name: null,
    logo_url: null,
    capabilities: { read: true, annotate: true, write: true },
    ...extra,
  };
}

describe('groupTotal', () => {
  it('leaves out accounts excluded from net worth and other currencies, like the classic sidebar', () => {
    const group: AccountGroup = {
      type: 'loan',
      label: 'Préstamos',
      classification: 'liability',
      accounts: [
        account('mortgage', 15_000_000, { excluded_from_net_worth: true }),
        account('car', 500_000),
        account('usd', 100_000, { currency: 'USD' }),
      ],
    };
    expect(groupTotal(group, 'EUR')).toBe(500_000);
  });
});

describe('trendTone', () => {
  it('favours rising assets and falling debts', () => {
    expect(trendTone(100, 'asset')).toBe('positive');
    expect(trendTone(-100, 'asset')).toBe('negative');
    expect(trendTone(-100, 'liability')).toBe('positive');
    expect(trendTone(100, 'liability')).toBe('negative');
    expect(trendTone(0, 'asset')).toBe('neutral');
  });
});

describe('rangeStart', () => {
  it('maps the chart periods to start dates', () => {
    const today = new Date(2026, 10, 30);
    expect(rangeStart('30d', today)).toBe('2026-10-31');
    expect(rangeStart('ytd', today)).toBe('2026-01-01');
    expect(rangeStart('all', today)).toBeUndefined();
  });
});

describe('sparklinePath', () => {
  it('draws nothing for a single point and spans the box otherwise', () => {
    expect(sparklinePath([5])).toBe('');
    const path = sparklinePath([0, 10]);
    expect(path.startsWith('M0.0,17.0')).toBe(true);
    expect(path.endsWith('L32.0,3.0')).toBe(true);
  });

  it('draws a flat series through the middle of the box', () => {
    expect(sparklinePath([4, 4, 4])).toBe('M0.0,10.0 L16.0,10.0 L32.0,10.0');
  });
});
