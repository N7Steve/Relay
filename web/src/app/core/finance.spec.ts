import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Finance } from './finance';

describe('Finance.refresh', () => {
  let finance: Finance;
  let http: HttpTestingController;

  const sheet = (amount: string) => ({
    currency: 'EUR',
    net_worth: { amount, currency: 'EUR', formatted: amount },
    assets: { amount, currency: 'EUR', formatted: amount },
    liabilities: { amount: '0', currency: 'EUR', formatted: '0' },
  });

  /** Answers one overview load (own accounts, managed accounts, balance sheet). */
  async function flushLoad(amount: string): Promise<void> {
    await Promise.resolve();
    const accounts = http.match((request) => request.url === '/api/v1/accounts');
    expect(accounts.length).toBe(2);
    for (const request of accounts) request.flush({ accounts: [], pagination: { total_pages: 1 } });
    await Promise.resolve();
    http.expectOne('/api/v1/balance_sheet').flush(sheet(amount));
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    finance = TestBed.inject(Finance);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('loads once when nothing else asks meanwhile', async () => {
    const done = finance.refresh();
    await flushLoad('1');
    await done;
    expect(finance.balanceSheet()?.net_worth.amount).toBe('1');
  });

  it('loads again after the pending load when refreshed mid-flight (after a write)', async () => {
    const first = finance.refresh();
    // A write lands while the first load is in flight; its refresh must not reuse stale figures.
    const second = finance.refresh();
    expect(second).toBe(first);

    await flushLoad('1');
    await new Promise((resolve) => setTimeout(resolve));
    await flushLoad('2');
    await second;

    expect(finance.balanceSheet()?.net_worth.amount).toBe('2');
    // Settled: the next refresh starts a fresh, single load.
    const third = finance.refresh();
    await flushLoad('3');
    await third;
    expect(finance.balanceSheet()?.net_worth.amount).toBe('3');
  });
});
