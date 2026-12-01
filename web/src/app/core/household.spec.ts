import type { Account } from './finance';
import { type FamilyAccounts, familyGroups } from './family';
import {
  HISTORY_RANGES,
  type HouseholdSetup,
  type MemberRow,
  contributionChart,
  fundPositions,
  fundingOptions,
  historyStart,
  memberRows,
  membersError,
  sharePercents,
} from './household';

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
  return { user_id, name: user_id, selected, weight };
}

describe('memberRows', () => {
  it('lists every eligible user, selected with their weight when already a member', () => {
    expect(memberRows(setup())).toEqual([
      { user_id: 'ana', name: 'Ana', selected: true, weight: 1 },
      { user_id: 'bea', name: 'Bea', selected: true, weight: 2 },
      { user_id: 'carla', name: 'Carla', selected: false, weight: 1 },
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

describe('fundPositions', () => {
  const lifetime = [
    { user_id: 'dani', name: 'Daniel', contributed: '10300', contributed_common: '10200', withdrawn: '0', shortfall: '0', ahead: '200' },
    { user_id: 'ana', name: 'Ana', contributed: '10000', contributed_common: '10000', withdrawn: '0', shortfall: '200', ahead: '0' },
    { user_id: 'bea', name: 'bea', contributed: '10000', withdrawn: '0', shortfall: '0', ahead: '0' },
  ];

  it('reads the global position of each member in the common fund', () => {
    const [dani, ana, bea] = fundPositions(lifetime, 'EUR');
    expect(dani.state).toBe('ahead');
    expect(dani.status).toContain('adelantado');
    expect(dani.status).toContain('200');
    expect(dani.contributed).toBe('10200');
    expect(dani.progress).toBe(100);
    expect(ana.state).toBe('pending');
    expect(ana.status).toMatch(/^Faltan 200/);
    expect(ana.progress).toBeCloseTo(98.04, 1);
    expect(bea.state).toBe('done');
    expect(bea.status).toBe('Al día');
    expect(bea.initial).toBe('B');
  });

  it('gives each member a fixed colour by position', () => {
    expect(fundPositions(lifetime, 'EUR').map((member) => member.color)).toEqual([
      'var(--color-blue-500)',
      'var(--color-orange-500)',
      'var(--color-violet-500)',
    ]);
  });
});

describe('contributionChart', () => {
  const members = [
    { user_id: 'ana', name: 'Ana' },
    { user_id: 'bea', name: 'Bea' },
  ];

  it('groups each month by member on round gridlines', () => {
    const chart = contributionChart(
      [
        { month: '2025-12-01', members: { ana: '200.0', bea: '0.0' } },
        { month: '2026-01-01', members: { ana: '850.0', bea: '425.5' } },
      ],
      members,
    );
    expect(chart.ticks.map((tick) => tick.value)).toEqual([0, 500, 1000]);
    expect(chart.ticks.at(-1)?.percent).toBe(100);
    expect(chart.columns.map((column) => column.label)).toEqual(['dic 25', 'ene 26']);
    expect(chart.columns[1].total).toBeCloseTo(1275.5);
    expect(chart.columns[1].bars.map((bar) => bar.user_id)).toEqual(['ana', 'bea']);
    expect(chart.columns[1].bars[0].percent).toBeCloseTo(85);
    expect(chart.columns[1].bars[1].percent).toBeCloseTo(42.55);
    expect(chart.columns[0].bars[1]).toEqual(expect.objectContaining({ amount: 0, percent: 0, color: 'var(--color-orange-500)' }));
  });

  it('has no scale without contributions', () => {
    const chart = contributionChart([{ month: '2026-11-01', members: {} }], members);
    expect(chart.ticks).toEqual([]);
    expect(chart.columns[0].bars.every((bar) => bar.percent === 0)).toBe(true);
  });
});

describe('historyStart', () => {
  const today = new Date(2026, 11, 1);

  it('starts the joint wealth chart where each period begins', () => {
    expect(historyStart('1m', today)).toBe('2026-11-01');
    expect(historyStart('3m', today)).toBe('2026-09-01');
    expect(historyStart('6m', today)).toBe('2026-06-01');
    expect(historyStart('ytd', today)).toBe('2026-01-01');
    expect(historyStart('1y', today)).toBe('2025-12-01');
    expect(historyStart('3y', today)).toBe('2023-12-01');
    expect(historyStart('5y', today)).toBe('2021-12-01');
  });

  it('asks from far back for «Todo»; the server starts at the first balance', () => {
    expect(historyStart('all', today)).toBe('1970-01-01');
    expect(HISTORY_RANGES.at(-1)).toEqual(expect.objectContaining({ value: 'all', label: 'Todo' }));
  });
});
