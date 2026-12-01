import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import { isoDate } from './format';
import { monthEnd } from './planning';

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
    members: { user_id: string; name: string; contributed: string; withdrawn: string; shortfall: string }[];
  } | null;
  adjustments: { id: string; transaction_id: string; name: string; date: string; amount: string; currency: string }[];
  expenses: HouseholdExpense[];
}

export interface HouseholdExpense {
  transaction_id: string;
  name: string;
  date: string;
  amount: string;
  currency: string;
}

/** get_household: who shares the account and who could. */
export interface HouseholdSetup {
  account_id: string;
  account_name: string;
  currency: string;
  household: boolean;
  members: { user_id: string; name: string; share_weight: number; monthly_contribution?: string | null }[];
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
  /** Agreed monthly common fund amount as typed ("" = none). */
  monthly: string;
}

/** The members form: every eligible user, selected when already a member. */
export function memberRows(setup: HouseholdSetup): MemberRow[] {
  const members = new Map(setup.members.map((member) => [member.user_id, member]));
  return setup.eligible_users.map((user) => ({
    user_id: user.user_id,
    name: user.name,
    selected: members.has(user.user_id),
    weight: members.get(user.user_id)?.share_weight ?? 1,
    monthly: members.get(user.user_id)?.monthly_contribution ? String(Number(members.get(user.user_id)!.monthly_contribution)).replace('.', ',') : '',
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
  if (selected.some((row) => row.monthly.trim() && monthlyAmount(row.monthly) === null)) return 'La aportación mensual debe ser un importe positivo.';
  return null;
}

/** A typed monthly amount as the API expects it ("200,5" → "200.5"); null when it is not a positive number or zero. */
export function monthlyAmount(value: string): string | null {
  const text = value.trim().replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  return /^\d+(\.\d{1,4})?$/.test(text) ? String(Number(text)) : null;
}

/** Outflows a specific contribution can fund, keeping the current link even when it is from another month. */
export function fundingOptions(expenses: readonly HouseholdExpense[], linkedId: string | null): (HouseholdExpense | { transaction_id: string; name: string; date: null; amount: null; currency: null })[] {
  if (!linkedId || expenses.some((row) => row.transaction_id === linkedId)) return [...expenses];
  return [...expenses, { transaction_id: linkedId, name: 'Gasto vinculado de otro mes', date: null, amount: null, currency: null }];
}

/** Household accounts: members, contributions and how shared expenses divide. */
@Injectable({ providedIn: 'root' })
export class Households {
  private readonly api = inject(Api);

  overview(accountId: string | null, month: Date): Promise<HouseholdOverview> {
    return this.api.action('get_household_overview', { ...(accountId ? { account_id: accountId } : {}), ...period(month) });
  }

  setup(accountId: string): Promise<HouseholdSetup> {
    return this.api.action('get_household', { account_id: accountId });
  }

  setMembers(accountId: string, rows: readonly MemberRow[]): Promise<HouseholdSetup> {
    const members = rows
      .filter((row) => row.selected)
      .map((row) => ({ user_id: row.user_id, share_weight: row.weight, monthly_contribution: row.monthly.trim() ? monthlyAmount(row.monthly) : null }));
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
