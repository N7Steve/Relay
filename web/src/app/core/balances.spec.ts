import type { QueryParams } from './api';
import { type BalanceRow, fetchBalances } from './balances';

/** A fake /balances endpoint: `days` rows newest first, paged like the API. */
function fakeApi(days: number) {
  const calls: QueryParams[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const rows: BalanceRow[] = Array.from({ length: days }, (_, index) => {
    const date = new Date(2020, 0, 1 + (days - 1 - index));
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return { date: iso, currency: 'EUR', balance_cents: days - index, end_balance_cents: days - index };
  });
  const api = {
    async get<T>(_path: string, query?: QueryParams): Promise<T> {
      calls.push(query ?? {});
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight--;
      const page = Number(query?.['page']);
      const perPage = Number(query?.['per_page']);
      return {
        balances: rows.slice((page - 1) * perPage, page * perPage),
        pagination: { total_pages: Math.ceil(rows.length / perPage) },
      } as T;
    },
  };
  return { api, calls, rows, maxInFlight: () => maxInFlight };
}

describe('fetchBalances', () => {
  it('loads every page, oldest first, without dropping the oldest history', async () => {
    const fake = fakeApi(4_550); // 46 pages: more than any earlier cap
    const rows = await fetchBalances(fake.api, { account_id: 'a1', start_date: '2020-01-01' });

    expect(rows.length).toBe(4_550);
    expect(rows[0].date).toBe('2020-01-01');
    expect(rows.every((row, index) => index === 0 || rows[index - 1].date < row.date)).toBe(true);
    expect(fake.calls.map((call) => call['page']).sort((a, b) => Number(a) - Number(b))).toEqual(Array.from({ length: 46 }, (_, i) => i + 1));
    expect(fake.calls.every((call) => call['account_id'] === 'a1' && call['per_page'] === 100)).toBe(true);
  });

  it('asks for page 1 first, then the rest a few at a time', async () => {
    const fake = fakeApi(1_000);
    await fetchBalances(fake.api, {});

    expect(fake.calls[0]['page']).toBe(1);
    expect(fake.maxInFlight()).toBeGreaterThan(1);
    expect(fake.maxInFlight()).toBeLessThanOrEqual(4);
  });

  it('makes a single request when everything fits in one page', async () => {
    const fake = fakeApi(3);
    const rows = await fetchBalances(fake.api, {});

    expect(fake.calls.length).toBe(1);
    expect(rows.map((row) => row.balance_cents)).toEqual([1, 2, 3]);
  });

  it('fails when any page fails', async () => {
    const api = {
      async get<T>(_path: string, query?: QueryParams): Promise<T> {
        if (query?.['page'] === 2) throw new Error('boom');
        return { balances: [], pagination: { total_pages: 3 } } as T;
      },
    };
    await expect(fetchBalances(api, {})).rejects.toThrow('boom');
  });
});
