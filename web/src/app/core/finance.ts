import { Injectable, computed, inject, signal } from '@angular/core';
import { Api } from './api';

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

export interface Account {
  id: string;
  name: string;
  balance: string;
  balance_cents: number;
  currency: string;
  classification: 'asset' | 'liability';
  account_type: string | null;
  subtype: string | null;
  status: string;
  institution_name: string | null;
  logo_url: string | null;
  capabilities: { read: boolean; annotate: boolean; write: boolean };
  /** Shared household account (members split its expenses). */
  household?: boolean;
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
  depository: 'Efectivo y bancos',
  investment: 'Inversiones',
  crypto: 'Cripto',
  property: 'Inmuebles',
  vehicle: 'Vehículos',
  other_asset: 'Otros activos',
  credit_card: 'Tarjetas de crédito',
  loan: 'Préstamos',
  other_liability: 'Otras deudas',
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
 * Cached financial overview: pages show the last known figures instantly and
 * refresh them in the background (stale-while-revalidate).
 */
@Injectable({ providedIn: 'root' })
export class Finance {
  private readonly api = inject(Api);
  readonly accounts = signal<Account[] | null>(null);
  readonly balanceSheet = signal<BalanceSheet | null>(null);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);
  readonly groups = computed(() => groupAccounts(this.accounts() ?? []));

  async refresh(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [accounts, sheet] = await Promise.all([
        this.loadAccounts(),
        this.api.get<BalanceSheet>('/balance_sheet'),
      ]);
      this.accounts.set(accounts);
      this.balanceSheet.set(sheet);
    } catch (err) {
      this.error.set(err);
    } finally {
      this.loading.set(false);
    }
  }

  private async loadAccounts(): Promise<Account[]> {
    const all: Account[] = [];
    for (let page = 1; ; page++) {
      const result = await this.api.get<AccountPage>('/accounts', { page, per_page: 100 });
      all.push(...result.accounts);
      if (page >= result.pagination.total_pages) return all;
    }
  }
}
