import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import { isoDate } from './format';
import type { MoneyAmount, Paged } from './planning';

// ── Investments ────────────────────────────────────────────────

export interface InvestmentReport {
  currency: string;
  portfolio_value: MoneyAmount;
  cash: MoneyAmount;
  holdings: MoneyAmount;
  unrealized_gains: MoneyAmount;
  totals: {
    contributions: MoneyAmount;
    withdrawals: MoneyAmount;
    dividends: MoneyAmount;
    interest: MoneyAmount;
    trades_count: number;
  };
}

export interface Holding {
  id: string;
  date: string;
  qty: string;
  price: string;
  amount: string;
  currency: string;
  avg_cost: string | null;
  account: { id: string; name: string };
  security: { id: string; ticker: string | null; name: string | null };
}

/** The most recent row of each holding (holdings are stored per day). */
export function latestHoldings(rows: readonly Holding[]): Holding[] {
  const latest = new Map<string, Holding>();
  for (const row of rows) {
    const key = `${row.account.id}:${row.security.id}`;
    const current = latest.get(key);
    if (!current || row.date > current.date) latest.set(key, row);
  }
  return [...latest.values()].filter((row) => Number(row.qty) !== 0);
}

// ── Loans ──────────────────────────────────────────────────────

export interface LoanSummary {
  currency: string;
  current_debt: MoneyAmount;
  original_principal: MoneyAmount | null;
  repaid_ratio: number | null;
  principal_repaid: MoneyAmount | null;
  interest_paid: MoneyAmount | null;
  current_rate: string | null;
  rate_type: string | null;
  payment: MoneyAmount | null;
  next_payment_date: string | null;
  next_payment_number: number | null;
  term_months: number | null;
  remaining_months: number | null;
  start_date: string | null;
  payoff_date: string | null;
}

export interface LoanAccount {
  id: string;
  name: string;
  institution_name: string | null;
  logo_url: string | null;
}

export interface LoanListItem {
  account: LoanAccount;
  summary: LoanSummary;
}

export interface LoanPayment {
  number: number;
  date: string;
  payment: string;
  principal: string;
  interest: string;
  prepayment: string;
  ending_balance: string;
  past: boolean;
}

export interface LoanRevision {
  effective_on: string;
  rate: string;
  status: string;
  reference_index_name: string | null;
  index_value: string | null;
  spread: string | null;
}

export interface LoanDetail extends LoanListItem {
  as_of: string;
  current_instalment: {
    number: number;
    date: string;
    total: MoneyAmount;
    principal: MoneyAmount;
    interest: MoneyAmount;
    insurance: MoneyAmount;
  } | null;
  rate: {
    structured: boolean;
    current_rate: string | null;
    next_revision: (LoanRevision & { new_payment: MoneyAmount | null; new_payment_date: string | null }) | null;
    revisions: LoanRevision[];
  };
  schedule: {
    currency: string;
    total_interest: MoneyAmount;
    total_paid: MoneyAmount;
    payoff_date: string | null;
    projected_payoff_date: string | null;
    payments: LoanPayment[];
  } | null;
}

// ── Rules and imports ─────────────────────────────────────────

export interface RuleCondition {
  condition_type: string;
  operator: string;
  value: string | null;
  sub_conditions: RuleCondition[];
}

export interface Rule {
  id: string;
  name: string | null;
  resource_type: string;
  active: boolean;
  effective_date: string | null;
  conditions: RuleCondition[];
  actions: { action_type: string; value: string | null }[];
}

export interface ImportItem {
  id: string;
  type: string;
  status: string;
  created_at: string;
  rows_count: number | null;
  error?: string;
}

// ── Household ─────────────────────────────────────────────────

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
  };
  members: {
    user_id: string;
    name: string;
    share_weight: number | string;
    contributed: string;
    withdrawn: string;
    share: string;
    balance: string;
  }[];
  categories: { category_id: string | null; category_name: string | null; amount: string }[];
}

// ── Settings ──────────────────────────────────────────────────

export interface Profile {
  id: string;
  first_name: string | null;
  last_name: string | null;
  locale: string | null;
  role: string;
}

export interface Preferences {
  default_period: string;
  default_account_order: string;
  theme: 'light' | 'dark' | 'system' | 'relay';
  preview_features_enabled: boolean;
}

export interface SecurityStatus {
  mfa_enabled: boolean;
  passkey_count: number;
  sso_identity_count: number;
  sessions: number;
  active_api_keys: number;
}

/** Investments, loans, rules, imports, household and settings data. */
@Injectable({ providedIn: 'root' })
export class Phase3 {
  private readonly api = inject(Api);

  investmentReport(start: Date, end: Date): Promise<InvestmentReport> {
    return this.api.action('get_investment_report', { start_date: isoDate(start), end_date: isoDate(end) });
  }

  async holdings(since: Date): Promise<Holding[]> {
    const rows: Holding[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.get<{ holdings: Holding[]; pagination: { total_pages: number } }>('/holdings', {
        start_date: isoDate(since),
        page,
        per_page: 100,
      });
      rows.push(...result.holdings);
      if (page >= result.pagination.total_pages) break;
    }
    return latestHoldings(rows);
  }

  async loans(): Promise<LoanListItem[]> {
    return (await this.api.get<{ loans: LoanListItem[] }>('/loans')).loans;
  }

  loan(id: string): Promise<LoanDetail> {
    return this.api.get(`/loans/${id}`);
  }

  async rules(): Promise<Rule[]> {
    const rules: Rule[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.get<{ data: Rule[]; meta: { next_page: number | null } }>('/rules', {
        page,
        per_page: 100,
      });
      rules.push(...result.data);
      if (!result.meta.next_page) break;
    }
    return rules;
  }

  async imports(): Promise<ImportItem[]> {
    return (await this.api.get<{ data: ImportItem[] }>('/imports', { per_page: 50 })).data;
  }

  householdReport(accountId: string, start: Date, end: Date): Promise<HouseholdReport> {
    return this.api.action('get_household_report', {
      account_id: accountId,
      start_date: isoDate(start),
      end_date: isoDate(end),
    });
  }

  profile(): Promise<Profile> {
    return this.api.action('get_profile');
  }

  updateProfile(changes: Partial<Pick<Profile, 'first_name' | 'last_name' | 'locale'>>): Promise<Profile> {
    return this.api.write('update_profile', changes);
  }

  preferences(): Promise<Preferences> {
    return this.api.action('get_preferences');
  }

  updatePreferences(changes: Partial<Preferences>): Promise<Preferences> {
    return this.api.write('update_preferences', changes);
  }

  security(): Promise<SecurityStatus> {
    return this.api.action('get_security_status');
  }
}

export type { Paged };
