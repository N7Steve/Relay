import { Injectable, computed, inject, signal } from '@angular/core';
import { Api, type QueryParams } from './api';

export interface MoneyValue {
  amount: string;
  currency: string;
  formatted: string;
}

export interface BalanceSheet {
  currency: string;
  net_worth: MoneyValue;
  assets: MoneyValue;
  liabilities: MoneyValue;
}

export interface Sparkline {
  /** Change over the last 30 days; null when the period starts at zero. */
  percent: number | null;
  /** Favourable for the account (assets up, debts down). */
  tone: 'positive' | 'negative' | 'neutral';
  points: number[];
}

export interface Account {
  id: string;
  name: string;
  balance: string;
  balance_cents: number;
  currency: string;
  classification: 'asset' | 'liability';
  account_type: string | null;
  subtype: string | null;
  subtype_label?: string;
  status: string;
  archived?: boolean;
  institution_name: string | null;
  logo_url: string | null;
  capabilities: { read: boolean; annotate: boolean; write: boolean };
  /** Roboadvisor or managed fund: takes its value, contributions and withdrawals, never hand-made movements. */
  managed_portfolio?: boolean;
  /** Shared household account (members split its expenses). */
  household?: boolean;
  /** Shared with other family members. */
  shared?: boolean;
  /** Left out of net worth and group totals (for example a mortgage). */
  excluded_from_net_worth?: boolean;
  /** Part of the balance in the user's net worth: their weight in a household account, 1 otherwise. */
  finance_share?: number;
  owner?: { id: string; name: string } | null;
  sparkline?: Sparkline;
}

interface AccountPage {
  accounts: Account[];
  pagination: { page: number; total_pages: number };
}

export interface AccountGroup {
  type: string;
  label: string;
  classification: 'asset' | 'liability';
  accounts: Account[];
}

export const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  depository: 'Efectivo',
  investment: 'Inversiones',
  crypto: 'Cripto',
  property: 'Inmuebles',
  vehicle: 'Vehículos',
  other_asset: 'Otros activos',
  credit_card: 'Tarjetas de crédito',
  loan: 'Préstamos',
  other_liability: 'Otras deudas',
};

/** Icon and accent colour per account type, as in the classic sidebar. */
export const ACCOUNT_TYPE_STYLE: Record<string, { icon: string; color: string }> = {
  depository: { icon: 'landmark', color: '#875BF7' },
  investment: { icon: 'chart-line', color: '#1570EF' },
  crypto: { icon: 'bitcoin', color: '#737373' },
  property: { icon: 'house', color: '#06AED4' },
  vehicle: { icon: 'car-front', color: '#F23E94' },
  other_asset: { icon: 'plus', color: '#12B76A' },
  credit_card: { icon: 'credit-card', color: '#F13636' },
  loan: { icon: 'hand-coins', color: '#D444F1' },
  other_liability: { icon: 'minus', color: '#737373' },
};

const TYPE_ORDER = Object.keys(ACCOUNT_TYPE_LABELS);

/** Groups accounts by type in the classic order: assets first, then debts. */
export function groupAccounts(accounts: readonly Account[]): AccountGroup[] {
  const groups = new Map<string, AccountGroup>();
  for (const account of accounts) {
    const type = account.account_type ?? 'other';
    let group = groups.get(type);
    if (!group) {
      group = {
        type,
        label: ACCOUNT_TYPE_LABELS[type] ?? 'Otras cuentas',
        classification: account.classification,
        accounts: [],
      };
      groups.set(type, group);
    }
    group.accounts.push(account);
  }
  const rank = (type: string) => (TYPE_ORDER.includes(type) ? TYPE_ORDER.indexOf(type) : TYPE_ORDER.length);
  return [...groups.values()].sort((a, b) => rank(a.type) - rank(b.type));
}

/**
 * A group's total like the classic sidebar: accounts left out of net worth
 * (such as a mortgage) do not count. Only the family currency is summed; the
 * server converts other currencies for the balance sheet.
 */
/**
 * Sidebar total of a group: every account (debts left out of net worth included, such as a
 * mortgage), each counting the user's share of a household account.
 */
export function groupDisplayTotal(group: AccountGroup, currency: string): number {
  return group.accounts
    .filter((account) => account.currency === currency)
    .reduce((sum, account) => sum + Math.round(account.balance_cents * (account.finance_share ?? 1)), 0);
}

export function groupTotal(group: AccountGroup, currency: string): number {
  return group.accounts
    .filter((account) => !account.excluded_from_net_worth && account.currency === currency)
    .reduce((sum, account) => sum + Math.round(account.balance_cents * (account.finance_share ?? 1)), 0);
}

/**
 * Cached financial overview: pages show the last known figures instantly and
 * refresh them in the background (stale-while-revalidate).
 */
@Injectable({ providedIn: 'root' })
export class Finance {
  private readonly api = inject(Api);
  readonly accounts = signal<Account[] | null>(null);
  /** Other members' accounts a family manager manages (classic "Familia"). */
  readonly familyAccounts = signal<Account[]>([]);
  readonly balanceSheet = signal<BalanceSheet | null>(null);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);
  readonly groups = computed(() => groupAccounts(this.accounts() ?? []));
  private pending: Promise<void> | null = null;
  /** A refresh() arrived while a load was in flight: that load may predate the write. */
  private stale = false;

  /** Every account the user can open, theirs and the ones they manage. */
  readonly allAccounts = computed(() => [...(this.accounts() ?? []), ...this.familyAccounts()]);

  /**
   * Reloads the overview. A call made while a load is in flight (it may have
   * started before the caller's write) runs one more load after it; every
   * caller waiting meanwhile resolves once that last load finishes.
   */
  refresh(): Promise<void> {
    if (this.pending) {
      this.stale = true;
      return this.pending;
    }
    this.pending = (async () => {
      try {
        do {
          this.stale = false;
          await this.load();
        } while (this.stale);
      } finally {
        this.pending = null;
      }
    })();
    return this.pending;
  }

  async updateAccountLogo({ id, logo_url }: Pick<Account, 'id' | 'logo_url'>): Promise<void> {
    // Apply the saved logo after any overview request that started before the upload.
    await this.pending;
    const update = (accounts: Account[]) => accounts.map((account) => (account.id === id ? { ...account, logo_url } : account));
    this.accounts.update((accounts) => (accounts ? update(accounts) : accounts));
    this.familyAccounts.update(update);
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [accounts, family, sheet] = await Promise.all([
        this.loadAccounts({ include_sparkline: true }),
        this.loadAccounts({ include_sparkline: true, family_managed: true }),
        this.api.get<BalanceSheet>('/balance_sheet'),
      ]);
      this.accounts.set(accounts);
      this.familyAccounts.set(family);
      this.balanceSheet.set(sheet);
    } catch (err) {
      this.error.set(err);
    } finally {
      this.loading.set(false);
    }
  }

  private async loadAccounts(query: QueryParams): Promise<Account[]> {
    const all: Account[] = [];
    for (let page = 1; ; page++) {
      const result = await this.api.get<AccountPage>('/accounts', { ...query, page, per_page: 100 });
      all.push(...result.accounts);
      if (page >= result.pagination.total_pages) return all;
    }
  }
}
