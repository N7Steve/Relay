import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import { formatMoney, minorUnits } from './format';
import { type MoneyAmount, toCents } from './planning';

/**
 * Loan detail, what-if simulation, balance chart and posted interest (GET
 * /loans/:id…), and the loan's terms as the classic loan screens edit them
 * (POST/PATCH/DELETE /loans/:id and /loans/:id/<rate_periods|rate_bonuses|…>).
 */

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
  /** Account the instalment is paid from (its Agenda series or the latest transfer in). */
  paying_account_id?: string | null;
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

export interface LoanRevision {
  /** Recorded revisions only. */
  id: string | null;
  effective_on: string;
  rate: string;
  rate_kind: 'fixed' | 'variable';
  status: 'projected' | 'pending' | 'calculated' | 'confirmed';
  base_rate: string | null;
  reference_index: string | null;
  reference_index_name: string | null;
  index_month: string | null;
  index_value: string | null;
  spread: string | null;
  bonus_points: string;
  composition: string;
}

export interface LoanPayment {
  number: number;
  date: string;
  payment: string;
  principal: string;
  interest: string;
  prepayment: string;
  ending_balance: string;
  rate: string | null;
  past: boolean;
}

export interface LoanPeriod {
  id: string;
  starts_on: string;
  rate_kind: 'fixed' | 'variable';
  base_rate: string | null;
  reference_index: string | null;
  reference_index_name: string | null;
  spread: string | null;
  floor_rate: string | null;
  review_interval_months: number;
  applies_bonuses: boolean;
  lender_name: string | null;
}

export interface LoanBonus {
  id: string;
  name: string;
  kind: string;
  points: string;
  active: boolean;
  annual_cost: MoneyAmount | null;
  annual_saving: MoneyAmount;
  annual_net: MoneyAmount | null;
}

export interface IndexValue {
  month: string;
  value: string;
  source: string;
}

export interface LoanIndex {
  key: string;
  name: string;
  auto_import: boolean;
  latest: IndexValue | null;
  history: IndexValue[];
  assumption: 'flat';
}

export interface LoanPrepayment {
  id: string;
  paid_on: string;
  amount: MoneyAmount;
  fee: MoneyAmount;
  mode: 'reduce_payment' | 'reduce_term';
  notes?: string | null;
  linked: boolean;
}

export interface LoanWriteOptions {
  source_accounts: { id: string; name: string }[];
  series_candidates: { id: string; title: string; account_name: string; amount: MoneyAmount; next_run_date: string | null }[];
  default_series_title: string;
  next_payment_date: string | null;
}

export interface LoanDetail extends LoanListItem {
  as_of: string;
  can_edit: boolean;
  /** Index values are instance-wide: super admins only. */
  can_edit_index: boolean;
  write_options: LoanWriteOptions | null;
  current_instalment: {
    number: number;
    date: string;
    total: MoneyAmount;
    principal: MoneyAmount;
    interest: MoneyAmount;
    insurance: MoneyAmount;
    ratios: { principal: number; interest: number; insurance: number };
  } | null;
  terms: {
    subtype: string | null;
    mortgage: boolean;
    rate_type: string | null;
    interest_accrual: 'monthly' | 'daily';
    interest_tracking: boolean;
    contract_managed: boolean;
    origination_date: string | null;
    maturity_date: string | null;
    term_months: number | null;
    months_elapsed: number;
    remaining_months: number | null;
    original_payoff_date: string | null;
    total_cost: MoneyAmount | null;
    insurance: boolean;
    total_insurance: MoneyAmount | null;
    insurance_rate: string | null;
    insurance_rate_type: string | null;
    down_payment: MoneyAmount | null;
    /** Borrowed per unit of down payment (a decimal string). */
    leverage_ratio: string | number | null;
    leverage_band: 'conservative' | 'moderate' | 'high' | null;
    initial_balance: string | null;
    interest_rate: string | null;
    start_date: string | null;
    /** Recorded rate changes of a loan without rate periods, oldest first. */
    rate_changes: { effective_date: string; rate: string }[];
  };
  rate: {
    structured: boolean;
    current_rate: string | null;
    exact_interest: boolean;
    current: LoanRevision | null;
    next_revision: (LoanRevision & { new_payment: MoneyAmount | null; new_payment_date: string | null }) | null;
    revisions: LoanRevision[];
    forecast: LoanRevision[];
    index_gap: string | null;
    periods: LoanPeriod[];
    bonus_balance: MoneyAmount | null;
    bonuses: LoanBonus[];
    index: LoanIndex | null;
  };
  schedule: {
    currency: string;
    re_amortising: boolean;
    opening_payment: MoneyAmount;
    total_interest: MoneyAmount;
    total_paid: MoneyAmount;
    remaining_interest: MoneyAmount;
    payoff_date: string | null;
    projected_payoff_date: string | null;
    projection: {
      applicable: boolean;
      converged: boolean | null;
      months_saved: number | null;
      interest_saved: MoneyAmount | null;
      balloon: MoneyAmount | null;
    };
    payments: LoanPayment[];
  } | null;
  prepayments: LoanPrepayment[];
  contract: {
    managed: boolean;
    series: { title: string; source_account_name: string; next_run_date: string | null; next_amount: MoneyAmount | null } | null;
    foreign_entries: { id: string; date: string; name: string; amount: MoneyAmount; entryable_type: string }[];
  };
}

export interface ScenarioOutcome {
  next_payment: MoneyAmount | null;
  payment_after_change: MoneyAmount | null;
  remaining_interest: MoneyAmount;
  remaining_paid: MoneyAmount;
  costs: MoneyAmount;
  total_cost: MoneyAmount;
  payoff_date: string | null;
}

export interface ScenarioInput {
  index_shift?: string;
  change_kind?: '' | 'fixed' | 'variable';
  change_on?: string;
  change_rate?: string;
  change_spread?: string;
  change_cost?: string;
  keep_bonuses?: boolean;
  prepayment_amount?: string;
  prepayment_on?: string;
  prepayment_mode?: 'reduce_term' | 'reduce_payment';
  prepayment_fee?: string;
}

export interface LoanScenario {
  as_of: string;
  currency: string;
  structured: boolean;
  /** What was simulated, server defaults included (change on the next revision, repayment on the next instalment). */
  inputs: Record<keyof ScenarioInput, string | boolean | null>;
  latest_index: { index_key: string; name: string; month: string; value: string } | null;
  baseline: ScenarioOutcome;
  proposal: ScenarioOutcome | null;
  net_saving: MoneyAmount | null;
  months_saved: number | null;
  sensitivity: { shift: string; index_value: string | null; baseline: ScenarioOutcome; proposal: ScenarioOutcome | null }[];
  prepayment_modes: {
    mode: 'reduce_term' | 'reduce_payment';
    outcome: ScenarioOutcome;
    net_saving: MoneyAmount | null;
    months_saved: number | null;
  }[];
}

export interface LoanTermsInput {
  name?: string;
  subtype?: string;
  initial_balance?: string;
  interest_rate?: string;
  rate_type?: string;
  term_months?: number | string;
  start_date?: string;
  down_payment?: string;
  interest_accrual?: 'monthly' | 'daily';
  interest_tracking?: boolean;
  insurance_rate?: string;
  insurance_rate_type?: string;
  rate_changes?: { effective_date: string; rate: string }[];
}

export interface NewLoanInput extends LoanTermsInput {
  name: string;
  balance: string;
  institution_name?: string;
  opening_balance_date?: string;
}

export interface RatePeriodInput {
  starts_on: string;
  rate_kind: 'fixed' | 'variable';
  base_rate?: string;
  reference_index?: string;
  spread?: string;
  review_interval_months: number | string;
  floor_rate?: string;
  applies_bonuses: boolean;
  lender_name?: string;
}

export interface RateBonusInput {
  name: string;
  kind: string;
  points: string;
  annual_cost?: string;
  active: boolean;
}

export interface PrepaymentInput {
  paid_on: string;
  amount: string;
  mode: 'reduce_term' | 'reduce_payment';
  fee?: string;
  notes?: string;
  source_account_id?: string;
}

export interface BalancePoint {
  date: string;
  balance: number;
}

export interface LoanPayoffChart {
  periods: string[];
  period: string;
  chart: {
    today: string;
    currency: string;
    domain_start: string;
    domain_end: string;
    actual: BalancePoint[];
    scheduled: BalancePoint[];
    projected: BalancePoint[];
    visible: string[];
    scheduled_payoff_date: string | null;
    projected_payoff_date: string | null;
    months_saved: number | null;
    interest_saved: number | null;
    balloon: number | null;
  } | null;
}

export interface InterestEntry {
  id: string;
  date: string;
  name: string;
  amount: MoneyAmount;
  from: string | null;
  to: string | null;
  days: number | null;
  average_balance: string | null;
  rates: { from: string; rate: string }[];
  accrual: 'daily' | 'monthly' | null;
}

@Injectable({ providedIn: 'root' })
export class Loans {
  private readonly api = inject(Api);

  async list(): Promise<LoanListItem[]> {
    return (await this.api.get<{ loans: LoanListItem[] }>('/loans')).loans;
  }

  detail(id: string): Promise<LoanDetail> {
    return this.api.get(`/loans/${id}`);
  }

  create(input: NewLoanInput): Promise<LoanDetail> {
    return this.api.post('/loans', { loan: input });
  }

  update(id: string, input: LoanTermsInput): Promise<LoanDetail> {
    return this.api.patch(`/loans/${id}`, { loan: input });
  }

  payoffChart(id: string, period?: string): Promise<LoanPayoffChart> {
    return this.api.get(`/loans/${id}/payoff_chart`, { period });
  }

  interestEntries(id: string): Promise<{ currency: string; interest_entries: InterestEntry[] }> {
    return this.api.get(`/loans/${id}/interest_entries`);
  }

  savePeriod(id: string, input: RatePeriodInput, periodId?: string): Promise<LoanPeriod> {
    return periodId
      ? this.api.patch(`/loans/${id}/rate_periods/${periodId}`, { rate_period: input })
      : this.api.post(`/loans/${id}/rate_periods`, { rate_period: input });
  }

  deletePeriod(id: string, periodId: string): Promise<void> {
    return this.api.delete(`/loans/${id}/rate_periods/${periodId}`);
  }

  saveBonus(id: string, input: Partial<RateBonusInput>, bonusId?: string): Promise<LoanBonus> {
    return bonusId
      ? this.api.patch(`/loans/${id}/rate_bonuses/${bonusId}`, { rate_bonus: input })
      : this.api.post(`/loans/${id}/rate_bonuses`, { rate_bonus: input });
  }

  deleteBonus(id: string, bonusId: string): Promise<void> {
    return this.api.delete(`/loans/${id}/rate_bonuses/${bonusId}`);
  }

  /** Brings a recorded revision in line with the lender's notice; it becomes confirmed. */
  confirmRevision(id: string, revisionId: string, input: { rate: string; index_value?: string }): Promise<LoanRevision> {
    return this.api.patch(`/loans/${id}/rate_revisions/${revisionId}`, { rate_revision: input });
  }

  deleteRevision(id: string, revisionId: string): Promise<void> {
    return this.api.delete(`/loans/${id}/rate_revisions/${revisionId}`);
  }

  /** Records the revisions due now; `recalculate` records every unconfirmed one again. */
  review(id: string, recalculate = false): Promise<{ recalculated: boolean; revisions: number }> {
    return this.api.post(`/loans/${id}/rate_review`, { recalculate });
  }

  addIndexValue(id: string, input: { index_key: string; month: string; value: string }): Promise<IndexValue & { index_key: string }> {
    return this.api.post(`/loans/${id}/reference_rates`, { reference_rate: input });
  }

  addPrepayment(id: string, input: PrepaymentInput): Promise<LoanPrepayment> {
    return this.api.post(`/loans/${id}/prepayments`, { prepayment: input });
  }

  deletePrepayment(id: string, prepaymentId: string): Promise<void> {
    return this.api.delete(`/loans/${id}/prepayments/${prepaymentId}`);
  }

  linkSeries(id: string, input: { scheduled_payment_id?: string; source_account_id?: string; title?: string }): Promise<unknown> {
    return this.api.post(`/loans/${id}/instalment_series`, { instalment_series: input });
  }

  removeForeignEntry(id: string, entryId: string): Promise<void> {
    return this.api.delete(`/loans/${id}/foreign_entries/${entryId}`);
  }

  /** Blank fields are left out so the server applies its defaults. */
  scenario(id: string, input: ScenarioInput = {}): Promise<LoanScenario> {
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined || value === null || value === '') continue;
      query[key] = String(value);
    }
    return this.api.get(`/loans/${id}/scenario`, query);
  }
}

// ── Formatting shared by the loan views ───────────────────────

export function loanMoney(value: MoneyAmount | null | undefined): string {
  if (!value) return '—';
  return formatMoney(toCents(value.amount, minorUnits(value.currency)), value.currency);
}

export function loanAmount(value: string | number | null | undefined, currency: string): string {
  if (value === null || value === undefined) return '—';
  return formatMoney(toCents(String(value), minorUnits(currency)), currency);
}

/** "3,839 %" as lenders quote rates: up to three decimals, at least two. */
export function loanPercent(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  return `${Number(value).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} %`;
}

/** Signed difference in percentage points: "+2,339 p.p.". */
export function pointsDelta(delta: number): string {
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  return `${sign}${Math.abs(delta).toLocaleString('es-ES', { maximumFractionDigits: 3 })} p.p.`;
}

/** "29 años y 1 mes", "8 meses". */
export function monthsLabel(months: number | null | undefined): string {
  if (months === null || months === undefined) return '—';
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts: string[] = [];
  if (years) parts.push(`${years} ${years === 1 ? 'año' : 'años'}`);
  if (rest || !years) parts.push(`${rest} ${rest === 1 ? 'mes' : 'meses'}`);
  return parts.join(' y ');
}

const monthFormat = new Intl.DateTimeFormat('es-ES', { month: 'short', year: 'numeric' });

/** "oct 2026" for an index month. */
export function monthLabel(value: string | null | undefined): string {
  if (!value) return '—';
  const [year, month] = value.split('-').map(Number);
  return monthFormat.format(new Date(year, month - 1, 1));
}

const INDEX_NAMES: Record<string, string> = { euribor_12m: 'Euríbor 12 meses' };

/** Spanish name of a reference index ("Euríbor 12 meses"); the API answers in the server's locale. */
export function indexName(key: string | null | undefined, fallback?: string | null): string {
  return (key && INDEX_NAMES[key]) || fallback || 'Índice';
}

/** How a revision's rate is built: "Euríbor 12 meses 3,239 % (oct 2026) + diferencial 1,80 % − bonificaciones 1,20 %". */
export function rateComposition(revision: LoanRevision): string {
  const parts =
    revision.rate_kind === 'variable'
      ? [
          `${indexName(revision.reference_index, revision.reference_index_name)} ${loanPercent(revision.index_value)}${revision.index_month ? ` (${monthLabel(revision.index_month)})` : ''}`,
          `+ diferencial ${loanPercent(revision.spread)}`,
        ]
      : [`Fijo ${loanPercent(revision.base_rate)}`];
  if (Number(revision.bonus_points) > 0) parts.push(`− bonificaciones ${loanPercent(revision.bonus_points)}`);
  return parts.join(' ');
}

export const REVISION_STATUS: Record<string, string> = {
  projected: 'Prevista',
  pending: 'Pendiente',
  calculated: 'Calculada',
  confirmed: 'Confirmada',
};

export const PREPAYMENT_MODES: Record<string, string> = {
  reduce_term: 'Reducir plazo',
  reduce_payment: 'Reducir cuota',
};

export const RATE_TYPES: Record<string, string> = { fixed: 'Fijo', variable: 'Variable', adjustable: 'Revisable', mixed: 'Mixto' };

export const LOAN_SUBTYPES: { value: string; label: string }[] = [
  { value: 'mortgage', label: 'Hipoteca' },
  { value: 'auto', label: 'Préstamo de coche' },
  { value: 'student', label: 'Préstamo de estudios' },
  { value: 'home_equity', label: 'Préstamo con garantía hipotecaria' },
  { value: 'line_of_credit', label: 'Línea de crédito' },
  { value: 'business', label: 'Préstamo empresarial' },
  { value: 'other', label: 'Otro préstamo' },
];

export const BONUS_KINDS: { value: string; label: string }[] = [
  { value: 'payroll', label: 'Nómina domiciliada' },
  { value: 'life_insurance', label: 'Seguro de vida' },
  { value: 'home_insurance', label: 'Seguro de hogar' },
  { value: 'pension', label: 'Plan de pensiones' },
  { value: 'other', label: 'Otro producto' },
];

/**
 * A decimal typed the Spanish way ("3,239", "-0,5", "1.234,56") as the API
 * takes it ("3.239"); blank stays blank. Unlike normalizeAmount it keeps the
 * sign (a spread can be negative).
 */
export function decimalInput(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value).trim().replace(/\s|%|€/g, '');
  if (!text) return '';
  const negative = text.startsWith('-') || text.startsWith('−');
  text = text.replace(/^[-−+]/, '');
  if (text.includes(',') && text.includes('.')) {
    text = text.lastIndexOf(',') > text.lastIndexOf('.') ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  } else if (text.includes(',')) {
    text = text.replace(',', '.');
  }
  return negative ? `-${text}` : text;
}

/**
 * A money amount typed the Spanish way: like decimalInput, but dots that group
 * thousands ("10.000", "157.500") are thousands, not decimals. Rates use
 * decimalInput, where "3.239" is a rate with three decimals.
 */
export function amountInput(value: string | number | null | undefined): string {
  const text = String(value ?? '').trim().replace(/\s|€/g, '');
  if (/^[-−]?\d{1,3}(\.\d{3})+$/.test(text)) return decimalInput(text.replace(/\./g, ''));
  return decimalInput(text);
}

/** A stored decimal ("3.239") as a Spanish form field shows it ("3,239"). */
export function decimalField(value: string | null | undefined): string {
  return value === null || value === undefined ? '' : String(value).replace('.', ',');
}
