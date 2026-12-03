import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import { isoDate } from './format';
import type { MoneyAmount } from './planning';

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
  /** Managed portfolios (roboadvisors) among the report's accounts. */
  managed_accounts?: { account_id: string; name?: string; tax_treatment: string | null }[];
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

/** Portfolio report and holdings. */
@Injectable({ providedIn: 'root' })
export class Investments {
  private readonly api = inject(Api);

  report(start: Date, end: Date): Promise<InvestmentReport> {
    return this.api.action('get_investment_report', { start_date: isoDate(start), end_date: isoDate(end) });
  }

  async holdings(since: Date, accountId?: string): Promise<Holding[]> {
    const rows: Holding[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.get<{ holdings: Holding[]; pagination: { total_pages: number } }>('/holdings', {
        start_date: isoDate(since),
        account_id: accountId,
        page,
        per_page: 100,
      });
      rows.push(...result.holdings);
      if (page >= result.pagination.total_pages) break;
    }
    return latestHoldings(rows);
  }
}
