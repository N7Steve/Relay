import { Injectable, inject } from '@angular/core';
import { Api } from '../../core/api';
import type { Account } from '../../core/finance';
import type { Paged } from '../../core/planning';

/** Rails accountable class names, as create_account expects them. */
export type AccountableType =
  | 'Depository'
  | 'CreditCard'
  | 'Investment'
  | 'Crypto'
  | 'Property'
  | 'Vehicle'
  | 'Loan'
  | 'OtherAsset'
  | 'OtherLiability';

export interface AccountAddress {
  id?: string;
  line1: string | null;
  line2?: string | null;
  locality: string | null;
  region: string | null;
  country: string | null;
  postal_code: string | null;
}

/** `details` of GET /accounts/:id: what the edit form and the account page need. */
export interface AccountDetails {
  notes: string | null;
  financial_treatment: 'included' | 'tracking' | 'outside_finances';
  archived: boolean;
  enable_transfer_matcher: boolean;
  transfer_matcher_enabled: boolean;
  draft: boolean;
  linked: boolean;
  provider_name: string | null;
  syncing: boolean;
  last_synced_at: string | null;
  supports_trades: boolean;
  managed_portfolio: boolean;
  can_delete_holdings: boolean;
  contract_managed: boolean;
  mortgage_loan: boolean;
  family_managed: boolean;
  custom_logo: boolean;
  tax_treatment: string | null;
  tax_treatment_label: string | null;
  accountable: Record<string, string | number | boolean | null>;
  address?: AccountAddress | null;
  treat_balance_as_available_credit?: boolean | null;
  /** The viewer's own share when someone else owns the account. */
  my_share?: { permission: 'full_control' | 'read_write' | 'read_only'; include_in_finances: boolean } | null;
}

export interface AccountWithDetails extends Account {
  institution_domain?: string | null;
  cash_balance_cents?: number;
  details: AccountDetails;
}

/**
 * get_managed_portfolio_performance: a managed portfolio's return over a window
 * (Investment::RoboadvisorPerformance#summary). Decimal strings in the account currency.
 */
export interface PortfolioPerformance {
  start_date: string;
  end_date: string;
  currency: string;
  opening_value: string;
  closing_value: string;
  /** Deposits less withdrawals in the window. */
  net_contributions: string;
  /** Value change not explained by contributions: closing − opening − net contributions. */
  profit_loss: string;
  /** Fraction (0.05 = 5 %); null when there is no capital to measure it against. */
  rate: string | null;
  /** Cumulative profit_loss per day, starting at zero. */
  series: { date: string; value: string }[];
}

/** A balance update (Valuation entry) from list_valuations. */
export interface ValuationRow {
  id: string;
  entryable_id: string;
  date: string;
  name: string;
  notes: string | null;
  amount: string;
  currency: string;
  linked: boolean;
  details: { kind?: string | null };
}

export interface ReconciliationPreview {
  old_balance: string | null;
  old_cash_balance: string | null;
  new_balance: string;
  new_cash_balance: string | null;
}

export interface SecurityRef {
  id: string;
  ticker: string | null;
  name: string | null;
  exchange_operating_mic: string | null;
  /** The account's synthetic cash security (interest and fees without a holding). */
  cash?: boolean;
}

/** A trade (Trade entry) from list_trades. */
export interface TradeRow {
  id: string;
  entryable_id: string;
  date: string;
  name: string;
  notes: string | null;
  amount: string;
  currency: string;
  excluded: boolean;
  linked: boolean;
  protection: string | null;
  security?: SecurityRef;
  details: { qty: string; price: string; fee: string | null; investment_activity_label: string | null; security_id: string | null };
}

/** A current holding from list_holdings. */
export interface HoldingRow {
  id: string;
  date: string;
  name: string;
  ticker: string | null;
  exchange_operating_mic: string | null;
  security_id: string;
  qty: string;
  price: string;
  amount: string | null;
  currency: string;
  cost_basis: string | null;
  cost_basis_locked: boolean;
  cost_basis_source: string | null;
  cost_basis_source_label: string | null;
  avg_cost: string | null;
  weight: string | null;
  security_remapped: boolean;
  provider_ticker: string | null;
}

export interface SyncState {
  account_id: string;
  syncing: boolean;
  latest: { id: string; status: string; created_at: string; updated_at: string } | null;
}

/** Account editing, balance updates, holdings and trades (/api/v1/actions and /accounts/:id). */
@Injectable({ providedIn: 'root' })
export class AccountsApi {
  private readonly api = inject(Api);

  details(id: string): Promise<AccountWithDetails> {
    return this.api.get(`/accounts/${id}`, { include_disabled: true });
  }

  create(payload: Record<string, unknown>): Promise<{ id: string }> {
    return this.api.write('create_account', payload);
  }

  update(id: string, payload: Record<string, unknown>): Promise<{ id: string }> {
    return this.api.write('update_account', { account_id: id, ...payload });
  }

  /** Custom logo from an /api/v1/files upload token; null removes it. */
  setLogo(id: string, uploadToken: string | null): Promise<{ attached: boolean }> {
    return this.api.write('set_local_image', { kind: 'account', account_id: id, upload_token: uploadToken });
  }

  recalculate(id: string): Promise<unknown> {
    return this.api.write('recalculate_account', { account_id: id });
  }

  syncState(id: string): Promise<SyncState> {
    return this.api.action('get_account_sync', { account_id: id });
  }

  // Balance updates
  valuations(accountId: string): Promise<ValuationRow[]> {
    return this.all<ValuationRow>('list_valuations', { account_id: accountId });
  }

  previewReconciliation(accountId: string, amount: string, date: string, valuationId?: string): Promise<ReconciliationPreview> {
    return this.api.action('preview_reconciliation', { account_id: accountId, amount, date, ...(valuationId ? { valuation_id: valuationId } : {}) });
  }

  reconcile(accountId: string, amount: string, date: string): Promise<ReconciliationPreview> {
    return this.api.write('reconcile_account', { account_id: accountId, amount, date });
  }

  updateValuation(valuationId: string, changes: { amount: string; date: string; notes?: string }): Promise<ValuationRow> {
    return this.api.write('update_valuation', { valuation_id: valuationId, ...changes });
  }

  deleteValuation(valuationId: string): Promise<unknown> {
    return this.api.write('delete_valuation', { valuation_id: valuationId });
  }

  updateManagedValue(accountId: string, amount: string, date: string): Promise<unknown> {
    return this.api.write('update_managed_portfolio_value', { account_id: accountId, amount, date });
  }

  /** Return of a managed portfolio since `startDate` (its whole history when omitted). */
  performance(accountId: string, startDate?: string): Promise<PortfolioPerformance> {
    return this.api.action('get_managed_portfolio_performance', { account_id: accountId, ...(startDate ? { start_date: startDate } : {}) });
  }

  // Holdings
  holdings(accountId: string): Promise<HoldingRow[]> {
    return this.all<HoldingRow>('list_holdings', { account_id: accountId });
  }

  setCostBasis(holdingId: string, total: string): Promise<HoldingRow> {
    return this.api.write('update_holding_cost_basis', { holding_id: holdingId, total_cost_basis: total });
  }

  unlockCostBasis(holdingId: string): Promise<HoldingRow> {
    return this.api.write('unlock_holding_cost_basis', { holding_id: holdingId });
  }

  remapSecurity(holdingId: string, ticker: string): Promise<HoldingRow> {
    return this.api.write('remap_holding_security', { holding_id: holdingId, ticker });
  }

  resetSecurity(holdingId: string): Promise<HoldingRow> {
    return this.api.write('reset_holding_security', { holding_id: holdingId });
  }

  async deleteHolding(holdingId: string): Promise<unknown> {
    const preview = await this.api.action<{ preview_token: string }>('preview_holding_deletion', { holding_id: holdingId });
    return this.api.write('delete_holding', { holding_id: holdingId, preview_token: preview.preview_token });
  }

  // Trades
  trades(accountId: string): Promise<TradeRow[]> {
    return this.all<TradeRow>('list_trades', { account_id: accountId });
  }

  createTrade(accountId: string, payload: Record<string, unknown>): Promise<unknown> {
    return this.api.write('create_trade', { account_id: accountId, ...payload });
  }

  updateTrade(tradeId: string, payload: Record<string, unknown>): Promise<TradeRow> {
    return this.api.write('update_trade', { trade_id: tradeId, ...payload });
  }

  deleteTrade(tradeId: string): Promise<unknown> {
    return this.api.write('delete_trade', { trade_id: tradeId });
  }

  unlockTrade(tradeId: string): Promise<TradeRow> {
    return this.api.write('unlock_trade', { trade_id: tradeId });
  }

  private async all<T>(operation: string, args: Record<string, unknown>): Promise<T[]> {
    const rows: T[] = [];
    for (let page = 1; page <= 50; page++) {
      const result = await this.api.action<Paged<T>>(operation, { ...args, page, per_page: 100 });
      rows.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return rows;
  }
}
