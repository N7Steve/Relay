import type { Api, QueryParams } from './api';

/** A row of GET /balances (the fields the app reads). */
export interface BalanceRow {
  date: string;
  currency: string;
  balance_cents: number;
  end_balance_cents: number;
}

interface BalancePage {
  balances: BalanceRow[];
  pagination: { total_pages: number };
}

/** The API's largest page. */
const PER_PAGE = 100;
/** Pages requested at once after the first one. */
const CONCURRENCY = 4;

/**
 * Every /balances row matching the filters, oldest first. The API pages them
 * newest first: page 1 says how many pages there are, then the rest load in
 * parallel (a few at a time) so long histories keep their oldest days.
 */
export async function fetchBalances(api: Pick<Api, 'get'>, filters: QueryParams): Promise<BalanceRow[]> {
  const page = (number: number) => api.get<BalancePage>('/balances', { ...filters, page: number, per_page: PER_PAGE });
  const first = await page(1);
  const total = Math.max(1, first.pagination.total_pages);
  const pages: BalanceRow[][] = [first.balances];
  let next = 2;
  const worker = async () => {
    while (next <= total) {
      const number = next++;
      pages[number - 1] = (await page(number)).balances;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total - 1) }, worker));
  return pages.flat().sort((a, b) => a.date.localeCompare(b.date));
}
