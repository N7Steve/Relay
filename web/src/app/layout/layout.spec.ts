import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type Account, type AccountGroup, Finance, groupTotal } from '../core/finance';
import { Session } from '../core/session';
import { rangeStart, trendTone } from '../pages/account-detail';
import { sparklinePath } from '../shared/sparkline';
import { AccountsPanel } from './accounts-panel';
import { railFor } from './nav';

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

describe('AccountsPanel', () => {
  it('updates account links and group totals when an account is archived', () => {
    const active = account('active-account', 500);
    const archived = account('archived-account', 1500);
    const accounts = signal([active, archived]);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Finance, useValue: { accounts, familyAccounts: signal([]) } },
        { provide: Session, useValue: { family: signal(null) } },
      ],
    });
    const fixture = TestBed.createComponent(AccountsPanel);
    const panel: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    expect(panel.querySelectorAll('.side-account')).toHaveLength(2);

    accounts.set([active, { ...archived, archived: true }]);
    fixture.detectChanges();
    expect(panel.querySelectorAll('.side-account')).toHaveLength(1);
    expect(panel.querySelector('.side-account-name')?.textContent).toContain(active.name);
    expect(panel.querySelector('.disclosure-total')?.textContent).toContain('5,00');
  });
});

describe('railFor', () => {
  const paths = (accounts: Partial<Account>[]) => railFor(accounts.map((item) => ({ account_type: 'depository', ...item }))).map((item) => item.path);

  it('shows Inversiones, Préstamos and Hogar only with accounts of their kind', () => {
    expect(paths([{}])).toEqual(['/', '/transactions', '/agenda', '/reports', '/knowledge']);
    expect(paths([{ account_type: 'crypto' }, { account_type: 'loan' }, { household: true }])).toEqual([
      '/',
      '/transactions',
      '/agenda',
      '/reports',
      '/investments',
      '/loans',
      '/household',
      '/knowledge',
    ]);
  });
});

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
