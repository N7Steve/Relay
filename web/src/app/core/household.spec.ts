import type { Account } from './finance';
import { type FamilyAccounts, familyGroups } from './family';
import { type HouseholdSetup, type MemberRow, fundingOptions, memberRows, membersError, monthlyAmount, sharePercents } from './household';

function setup(overrides: Partial<HouseholdSetup> = {}): HouseholdSetup {
  return {
    account_id: 'acc',
    account_name: 'Cuenta común',
    currency: 'EUR',
    household: true,
    members: [
      { user_id: 'ana', name: 'Ana', share_weight: 1 },
      { user_id: 'bea', name: 'Bea', share_weight: 2 },
    ],
    eligible_users: [
      { user_id: 'ana', name: 'Ana' },
      { user_id: 'bea', name: 'Bea' },
      { user_id: 'carla', name: 'Carla' },
    ],
    capabilities: { read: true, annotate: true, write: true },
    ...overrides,
  };
}

function row(user_id: string, selected: boolean, weight = 1): MemberRow {
  return { user_id, name: user_id, selected, weight, monthly: '' };
}

describe('memberRows', () => {
  it('lists every eligible user, selected with their weight when already a member', () => {
    expect(memberRows(setup())).toEqual([
      { user_id: 'ana', name: 'Ana', selected: true, weight: 1, monthly: '' },
      { user_id: 'bea', name: 'Bea', selected: true, weight: 2, monthly: '' },
      { user_id: 'carla', name: 'Carla', selected: false, weight: 1, monthly: '' },
    ]);
  });
});

describe('sharePercents', () => {
  it('divides by weight among the selected members only', () => {
    const percents = sharePercents([row('ana', true, 1), row('bea', true, 2), row('carla', false, 5)]);
    expect(percents.get('ana')).toBe('33,3 %');
    expect(percents.get('bea')).toBe('66,7 %');
    expect(percents.has('carla')).toBe(false);
  });

  it('gives equal parts with equal weights', () => {
    const percents = sharePercents([row('ana', true), row('bea', true), row('carla', true)]);
    expect(percents.get('carla')).toBe('33,3 %');
  });
});

describe('membersError', () => {
  it('needs two members, or none to turn the household off', () => {
    expect(membersError([row('ana', true), row('bea', false)])).toContain('al menos dos');
    expect(membersError([row('ana', false), row('bea', false)])).toBeNull();
    expect(membersError([row('ana', true), row('bea', true)])).toBeNull();
  });

  it('rejects weights outside 1–100', () => {
    expect(membersError([row('ana', true, 0), row('bea', true)])).toContain('entre 1 y 100');
    expect(membersError([row('ana', true, 101), row('bea', true)])).toContain('entre 1 y 100');
    expect(membersError([row('ana', true, 1.5), row('bea', true)])).toContain('enteros');
  });
});

describe('fundingOptions', () => {
  const expenses = [{ transaction_id: 't1', name: 'Coche', date: '2026-11-03', amount: '300', currency: 'EUR' }];

  it('keeps a linked expense from another month selectable', () => {
    expect(fundingOptions(expenses, 'old').map((option) => option.transaction_id)).toEqual(['t1', 'old']);
    expect(fundingOptions(expenses, 't1')).toEqual(expenses);
    expect(fundingOptions(expenses, null)).toEqual(expenses);
  });
});

describe('familyGroups', () => {
  const account = { id: 'x', name: 'Cuenta' } as Account;

  it('orders members alphabetically and adds unowned accounts last', () => {
    const data: FamilyAccounts = {
      show_family_accounts: true,
      members: [
        { id: 'm2', name: 'zoe', role: 'member', accounts: [] },
        { id: 'm1', name: 'Álvaro', role: 'admin', accounts: [account] },
      ],
      unowned_accounts: [account],
    };
    expect(familyGroups(data).map((group) => [group.name, group.role])).toEqual([
      ['Álvaro', 'admin'],
      ['zoe', 'member'],
      ['Sin propietario', null],
    ]);
  });

  it('leaves out the unowned group when every account has an owner', () => {
    expect(familyGroups({ show_family_accounts: true, members: [], unowned_accounts: [] })).toEqual([]);
  });
});

describe('monthlyAmount', () => {
  it('reads Spanish and plain amounts', () => {
    expect(monthlyAmount('200')).toBe('200');
    expect(monthlyAmount('200,50 €')).toBe('200.5');
    expect(monthlyAmount('1.000')).toBe('1000');
    expect(monthlyAmount('-5')).toBeNull();
    expect(monthlyAmount('abc')).toBeNull();
  });
});
