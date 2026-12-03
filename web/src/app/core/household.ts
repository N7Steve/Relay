import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import { formatMoney, isoDate, minorUnits, parseDate } from './format';
import { monthEnd, toCents } from './planning';

export type ContributionPurpose = 'common' | 'specific';

export const PURPOSE_LABELS: Record<ContributionPurpose, string> = {
  common: 'Fondo común',
  specific: 'Gasto concreto',
};

/** Same limit as HouseholdMember::MAX_WEIGHT. */
export const MAX_SHARE_WEIGHT = 100;

export interface HouseholdTrend {
  current: string;
  previous: string;
  value: string;
  percent: number | null;
  favorable_direction: string;
}

/** get_household_overview: the classic household page minus the monthly report. */
export interface HouseholdOverview {
  currency: string;
  start_date: string;
  end_date: string;
  account_id: string | null;
  accounts: { account_id: string; name: string; currency: string; capabilities: { read: boolean; annotate: boolean; write: boolean } }[];
  wealth_accounts: boolean;
  portfolio: { assets: string; liabilities: string; net: string } | null;
  history: { start_date: string; end_date: string; points: { date: string; value: string }[]; trend: HouseholdTrend | null } | null;
  lifetime: {
    start_date: string;
    end_date: string;
    currency: string;
    members: LifetimeMember[];
  } | null;
  /** Each member's common contributions per month (account currency); null when an exchange rate is missing. */
  contribution_months?: ContributionMonth[] | null;
  adjustments: { id: string; transaction_id: string; name: string; date: string; amount: string; currency: string }[];
  expenses: HouseholdExpense[];
}

/** A member's global position in the common fund, since the account's first movement. */
export interface LifetimeMember {
  user_id: string;
  name: string;
  share_weight?: number;
  contributed: string;
  contributed_common?: string;
  contributed_specific?: string;
  withdrawn: string;
  /** Common contributions still missing to match the member who put in most (by weight). */
  shortfall: string;
  /** How far the member who put in most leads the next one (0 for everyone else). */
  ahead?: string;
}

export interface ContributionMonth {
  /** First day of the month, "2026-11-01". */
  month: string;
  /** Common contributions by user id, as decimal strings. */
  members: Record<string, string>;
}

export interface HouseholdExpense {
  transaction_id: string;
  name: string;
  date: string;
  amount: string;
  currency: string;
}

/** A member of a household account; avatar_key versions their profile picture (null without one). */
export interface HouseholdMemberRef {
  user_id: string;
  name: string;
  share_weight: number;
  initials?: string;
  avatar_key?: string | null;
}

/** get_household: who shares the account and who could. */
export interface HouseholdSetup {
  account_id: string;
  account_name: string;
  currency: string;
  household: boolean;
  members: HouseholdMemberRef[];
  eligible_users: { user_id: string; name: string }[];
  capabilities: { read: boolean; annotate: boolean; write: boolean };
}

export interface HouseholdContribution {
  id: string;
  account_id: string;
  transaction_id: string;
  contributor_id: string;
  contributor_name: string;
  purpose: ContributionPurpose;
  notes: string | null;
  funded_transaction_id: string | null;
  date: string;
  amount: string;
  currency: string;
  excluded?: boolean;
}

export interface HouseholdCandidate {
  id: string;
  transaction_id: string;
  name: string;
  date: string;
  amount: string;
  currency: string;
  suggested_contributor_id: string | null;
  is_transfer: boolean;
}

export interface ContributionDraft {
  contributor_id: string;
  purpose: ContributionPurpose;
  notes: string;
  funded_transaction_id: string | null;
}

export interface MemberRow {
  user_id: string;
  name: string;
  selected: boolean;
  weight: number;
}

/** The members form: every eligible user, selected when already a member. */
export function memberRows(setup: HouseholdSetup): MemberRow[] {
  const members = new Map(setup.members.map((member) => [member.user_id, member]));
  return setup.eligible_users.map((user) => ({
    user_id: user.user_id,
    name: user.name,
    selected: members.has(user.user_id),
    weight: members.get(user.user_id)?.share_weight ?? 1,
  }));
}

/** Each selected member's part of every expense, as a rounded percentage ("33 %"). */
export function sharePercents(rows: readonly MemberRow[]): Map<string, string> {
  const selected = rows.filter((row) => row.selected && row.weight > 0);
  const total = selected.reduce((sum, row) => sum + row.weight, 0);
  return new Map(
    selected.map((row) => [row.user_id, `${((row.weight / total) * 100).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`]),
  );
}

/** Why the members form cannot be saved yet; null when it can. No members at all turns the household off. */
export function membersError(rows: readonly MemberRow[]): string | null {
  const selected = rows.filter((row) => row.selected);
  if (selected.length === 1) return 'Un hogar necesita al menos dos miembros.';
  if (selected.some((row) => !Number.isInteger(row.weight) || row.weight < 1 || row.weight > MAX_SHARE_WEIGHT)) {
    return `Los pesos deben ser números enteros entre 1 y ${MAX_SHARE_WEIGHT}.`;
  }
  return null;
}

/** Series colours for members, in fixed order (validated for colour-blind separation in light and dark). */
export const MEMBER_COLORS = ['var(--color-blue-500)', 'var(--color-orange-500)', 'var(--color-violet-500)', 'var(--color-pink-500)'] as const;

/** A member's colour by their position; members beyond the palette share a neutral grey (names stay in the legend and tooltip). */
export function memberColor(index: number): string {
  return MEMBER_COLORS[index] ?? 'var(--text-subdued)';
}

export interface FundPosition {
  user_id: string;
  name: string;
  initial: string;
  color: string;
  contributed: string;
  pending: string;
  ahead: string;
  /** 0–100: common contributions against what matches the member who put in most. */
  progress: number;
  state: 'done' | 'pending' | 'ahead';
  status: string;
  icon: string;
  tone: string;
}

/** Each member's global common fund position: «Faltan X», «Al día» or «+X adelantado». */
export function fundPositions(members: readonly LifetimeMember[], currency: string): FundPosition[] {
  const money = (value: string) => formatMoney(toCents(value, minorUnits(currency)), currency);
  return members.map((member, index) => {
    const contributed = member.contributed_common ?? member.contributed;
    const pending = Number(member.shortfall);
    const ahead = member.ahead ?? '0';
    const target = Number(contributed) + Math.max(pending, 0);
    const state: FundPosition['state'] = pending > 0 ? 'pending' : Number(ahead) > 0 ? 'ahead' : 'done';
    return {
      user_id: member.user_id,
      name: member.name,
      initial: member.name.trim().charAt(0).toUpperCase(),
      color: memberColor(index),
      contributed,
      pending: member.shortfall,
      ahead,
      progress: target > 0 ? Math.min(100, (Number(contributed) / target) * 100) : 0,
      state,
      status: state === 'pending' ? `Faltan ${money(member.shortfall)}` : state === 'ahead' ? `+${money(ahead)} adelantado` : 'Al día',
      icon: state === 'pending' ? 'hourglass' : state === 'ahead' ? 'trending-up' : 'circle-check',
      tone: state === 'pending' ? 'var(--color-warning)' : state === 'ahead' ? 'var(--color-blue-500)' : 'var(--color-success)',
    };
  });
}

export interface ChartColumn {
  month: string;
  /** "nov", or "ene 26" at the first column and every January. */
  label: string;
  /** "noviembre de 2026". */
  title: string;
  total: number;
  bars: { user_id: string; name: string; color: string; amount: number; percent: number }[];
}

export interface ContributionChart {
  columns: ChartColumn[];
  /** Gridline values, bottom to top, with their height in percent. */
  ticks: { value: number; percent: number }[];
}

const shortMonth = new Intl.DateTimeFormat('es-ES', { month: 'short' });
const longMonth = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });

/** Grouped bars per month, one per member (in member order, so colours follow the member), on a scale with round gridlines. */
export function contributionChart(
  months: readonly ContributionMonth[],
  members: readonly { user_id: string; name: string }[],
): ContributionChart {
  const largest = Math.max(0, ...months.flatMap((row) => members.map((member) => Number(row.members[member.user_id] ?? 0))));
  const step = niceStep(largest / 4);
  const top = step > 0 ? Math.ceil(largest / step) * step : 0;
  const ticks = top > 0 ? Array.from({ length: Math.round(top / step) + 1 }, (_, index) => ({ value: index * step, percent: ((index * step) / top) * 100 })) : [];
  const columns = months.map((row, index) => {
    const date = parseDate(row.month);
    const month = shortMonth.format(date).replace('.', '');
    const bars = members.map((member, position) => {
      const amount = Number(row.members[member.user_id] ?? 0);
      return { user_id: member.user_id, name: member.name, color: memberColor(position), amount, percent: top > 0 ? (Math.max(amount, 0) / top) * 100 : 0 };
    });
    return {
      month: row.month,
      label: index === 0 || date.getMonth() === 0 ? `${month} ${String(date.getFullYear()).slice(2)}` : month,
      title: longMonth.format(date),
      total: bars.reduce((sum, bar) => sum + bar.amount, 0),
      bars,
    };
  });
  return { columns, ticks };
}

/** 1, 2 or 5 times a power of ten, at least `raw`. */
function niceStep(raw: number): number {
  if (!(raw > 0)) return 0;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power;
}

export type HistoryRange = '1m' | '3m' | '6m' | 'ytd' | '1y' | '3y' | '5y' | 'all';

/** Periods of the joint wealth chart, as the home net worth chart picks them. */
export const HISTORY_RANGES: { value: HistoryRange; label: string; caption: string }[] = [
  { value: '1m', label: '1M', caption: 'últimos 30 días' },
  { value: '3m', label: '3M', caption: 'últimos 3 meses' },
  { value: '6m', label: '6M', caption: 'últimos 6 meses' },
  { value: 'ytd', label: 'Año', caption: 'este año' },
  { value: '1y', label: '1A', caption: 'último año' },
  { value: '3y', label: '3A', caption: 'últimos 3 años' },
  { value: '5y', label: '5A', caption: 'últimos 5 años' },
  { value: 'all', label: 'Todo', caption: 'desde el inicio' },
];

/** The server starts the history at the first recorded balance, so «Todo» just asks from far back. */
const ALL_TIME_START = '1970-01-01';

/** history_start_date for get_household_overview: where the joint wealth chart begins. */
export function historyStart(range: HistoryRange, today = new Date()): string {
  const back = (months: number) => isoDate(new Date(today.getFullYear(), today.getMonth() - months, today.getDate()));
  switch (range) {
    case '1m':
      return isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30));
    case '3m':
      return back(3);
    case '6m':
      return back(6);
    case 'ytd':
      return isoDate(new Date(today.getFullYear(), 0, 1));
    case '1y':
      return back(12);
    case '3y':
      return back(36);
    case '5y':
      return back(60);
    default:
      return ALL_TIME_START;
  }
}

/** Outflows a specific contribution can fund, keeping the current link even when it is from another month. */
export function fundingOptions(expenses: readonly HouseholdExpense[], linkedId: string | null): (HouseholdExpense | { transaction_id: string; name: string; date: null; amount: null; currency: null })[] {
  if (!linkedId || expenses.some((row) => row.transaction_id === linkedId)) return [...expenses];
  return [...expenses, { transaction_id: linkedId, name: 'Gasto vinculado de otro mes', date: null, amount: null, currency: null }];
}

export interface HouseholdReport {
  account_id: string;
  account_name: string;
  currency: string;
  start_date: string;
  end_date: string;
  totals: {
    expenses: string;
    contributions: string;
    contributions_common: string;
    contributions_specific: string;
    withdrawals: string;
    pending_amount: string;
    pending_count: number;
    net_activity: string;
    other_outflows?: string;
    mortgage_paid?: string;
    /** Outflows marked as household adjustments (money returned to members). */
    compensations?: string;
    other_inflows?: string;
  };
  members: {
    user_id: string;
    name: string;
    share_weight: number | string;
    contributed: string;
    contributed_common?: string;
    contributed_specific?: string;
    withdrawn: string;
    compensated?: string;
    share: string;
    balance: string;
    /** Common fund target of the period and how far the member is from it. */
    common_fund?: { target: string; pending: string; ahead: string };
  }[];
  categories: { category_id: string | null; category_name: string | null; amount: string; shares?: Record<string, string> }[];
}

/** Household accounts: members, contributions and how shared expenses divide. */
@Injectable({ providedIn: 'root' })
export class Households {
  private readonly api = inject(Api);

  /** `historyStart` is where the joint wealth chart begins (the server defaults to one year ago). */
  overview(accountId: string | null, month: Date, historyStart?: string): Promise<HouseholdOverview> {
    return this.api.action('get_household_overview', {
      ...(accountId ? { account_id: accountId } : {}),
      ...period(month),
      ...(historyStart ? { history_start_date: historyStart } : {}),
    });
  }

  report(accountId: string, start: Date, end: Date): Promise<HouseholdReport> {
    return this.api.action('get_household_report', {
      account_id: accountId,
      start_date: isoDate(start),
      end_date: isoDate(end),
    });
  }

  setup(accountId: string): Promise<HouseholdSetup> {
    return this.api.action('get_household', { account_id: accountId });
  }

  setMembers(accountId: string, rows: readonly MemberRow[]): Promise<HouseholdSetup> {
    const members = rows.filter((row) => row.selected).map((row) => ({ user_id: row.user_id, share_weight: row.weight }));
    return this.api.write('set_household_members', { account_id: accountId, members });
  }

  async contributions(accountId: string, month: Date): Promise<HouseholdContribution[]> {
    const result = await this.api.action<{ data: HouseholdContribution[] }>('list_household_contributions', {
      account_id: accountId,
      ...period(month),
      per_page: 100,
    });
    return result.data;
  }

  async candidates(accountId: string, month: Date): Promise<HouseholdCandidate[]> {
    const result = await this.api.action<{ data: HouseholdCandidate[] }>('list_household_contribution_candidates', {
      account_id: accountId,
      ...period(month),
      per_page: 50,
    });
    return result.data;
  }

  record(transactionId: string, draft: ContributionDraft): Promise<HouseholdContribution> {
    return this.api.write('record_household_contribution', {
      transaction_id: transactionId,
      contributor_id: draft.contributor_id,
      purpose: draft.purpose,
      notes: draft.notes.trim(),
      funded_transaction_id: draft.purpose === 'specific' ? draft.funded_transaction_id : null,
    });
  }

  remove(transactionId: string): Promise<{ deleted: boolean }> {
    return this.api.write('delete_household_contribution', { transaction_id: transactionId });
  }

  recordSuggested(accountId: string, month: Date): Promise<{ recorded: number }> {
    return this.api.write('record_suggested_household_contributions', { account_id: accountId, ...period(month) });
  }
}

function period(month: Date): { start_date: string; end_date: string } {
  return { start_date: isoDate(month), end_date: isoDate(monthEnd(month)) };
}
