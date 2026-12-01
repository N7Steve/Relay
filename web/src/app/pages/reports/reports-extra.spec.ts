import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { customMonthEnd, customMonthStart, periodFor, periodLabel, shiftPeriod } from '../../core/reports';
import { CSV_TEMPLATE_TYPES, presetType } from '../imports/api';
import { BreakdownApi, shareOf, sheetsFeedUrl } from './breakdown-api';
import { householdCategoryParams } from './breakdown-household';
import { barWidth, movementsLabel, sortGroups } from './report-breakdown';
import { budgetUsed, periodMonths, savingsRate } from './report-print';

describe('custom month periods', () => {
  const today = new Date(2026, 10, 30);

  it('follows Family#custom_month_start_for', () => {
    expect(customMonthStart(new Date(2026, 10, 30), 25)).toEqual(new Date(2026, 10, 25));
    expect(customMonthStart(new Date(2026, 10, 10), 25)).toEqual(new Date(2026, 9, 25));
    expect(customMonthEnd(new Date(2026, 10, 10), 25)).toEqual(new Date(2026, 10, 24));
    expect(customMonthStart(new Date(2026, 0, 3), 25)).toEqual(new Date(2025, 11, 25));
  });

  it('builds monthly, quarterly and 6-month periods on custom months', () => {
    expect(periodFor('monthly', today, undefined, 25)).toEqual({ type: 'monthly', start: new Date(2026, 10, 25), end: new Date(2026, 11, 24) });
    const quarter = periodFor('quarterly', today, undefined, 25);
    expect(quarter.start).toEqual(new Date(2026, 8, 25));
    expect(quarter.end).toEqual(new Date(2026, 11, 24));
    const six = periodFor('last_6_months', today, undefined, 25);
    expect(six.start).toEqual(new Date(2026, 5, 25));
    expect(six.end).toEqual(new Date(2026, 11, 24));
    expect(periodFor('ytd', today, undefined, 25).start).toEqual(new Date(2026, 0, 1));
  });

  it('navigates custom months like the classic reports', () => {
    const month = periodFor('monthly', today, undefined, 25);
    const previous = shiftPeriod(month, -1, 25, today);
    expect(previous).toEqual({ type: 'monthly', start: new Date(2026, 9, 25), end: new Date(2026, 10, 24) });
    expect(shiftPeriod(previous, 1, 25, today)).toEqual(month);
    const quarter = shiftPeriod(periodFor('quarterly', today, undefined, 25), -1, 25, today);
    expect(quarter.start).toEqual(new Date(2026, 5, 25));
    expect(quarter.end).toEqual(new Date(2026, 8, 24));
  });

  it('keeps calendar behaviour with the default start day', () => {
    const six = periodFor('last_6_months', today);
    const back = shiftPeriod(six, -1, 1, today);
    expect(back).toEqual({ type: 'last_6_months', start: new Date(2025, 11, 1), end: new Date(2026, 4, 31) });
    expect(shiftPeriod(back, 1, 1, today)).toEqual(six);
  });

  it('labels custom months by their dates', () => {
    expect(periodLabel(periodFor('monthly', today, undefined, 25))).toContain('25');
    expect(periodLabel(periodFor('monthly', today))).toBe('noviembre de 2026');
  });
});

describe('transactions breakdown helpers', () => {
  const rows = [
    { key: 'a', total: '10', count: 5 },
    { key: 'b', total: '30', count: 1 },
    { key: 'c', total: '20', count: 3 },
  ];

  it('sorts by amount or by movements', () => {
    expect(sortGroups(rows, 'amount', 'desc').map((row) => row.key)).toEqual(['b', 'c', 'a']);
    expect(sortGroups(rows, 'amount', 'asc').map((row) => row.key)).toEqual(['a', 'c', 'b']);
    expect(sortGroups(rows, 'count', 'desc').map((row) => row.key)).toEqual(['a', 'c', 'b']);
  });

  it('labels movement counts like the classic rows', () => {
    expect(movementsLabel(1)).toBe('1 movimiento');
    expect(movementsLabel(12)).toBe('12 movimientos');
    expect(movementsLabel(1200)).toBe(`${(1200).toLocaleString('es-ES')} movimientos`);
  });

  it('scales bars against the largest row', () => {
    expect(barWidth('30', 60)).toBe(50);
    expect(barWidth('90', 60)).toBe(100);
    expect(barWidth('5', 0)).toBe(0);
  });

  it('formats shares with one decimal', () => {
    expect(shareOf('25', '200')).toBe('12,5 %');
    expect(shareOf('5', '0')).toBe('0,0 %');
  });

  it('builds the Google Sheets feed on the web origin without any key', () => {
    const url = sheetsFeedUrl(
      { type: 'monthly', start: new Date(2026, 10, 25), end: new Date(2026, 11, 24) },
      { protocol: 'http:', host: '192.168.1.200:3002' },
    );
    expect(url).toBe('http://192.168.1.200:3002/reports/export_transactions.csv?period_type=monthly&start_date=2026-11-25&end_date=2026-12-24');
    expect(url).not.toContain('api_key');
  });

  it('exports the breakdown CSV through the API operation, not classic Relay', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const api = TestBed.inject(BreakdownApi);
    const backend = TestBed.inject(HttpTestingController);

    const file = api.exportCsv({ start: new Date(2026, 10, 25), end: new Date(2026, 11, 24) });
    const request = backend.expectOne('/api/v1/actions/export_transactions_breakdown');
    expect(request.request.method).toBe('POST');
    expect(request.request.body.arguments).toEqual({ start_date: '2026-11-25', end_date: '2026-12-24' });
    request.flush({ filename: 'transactions_breakdown_20261125_to_20261224.csv', csv: 'Categoría;Total\n', content_type: 'text/csv' });
    await expect(file).resolves.toEqual({ filename: 'transactions_breakdown_20261125_to_20261224.csv', csv: 'Categoría;Total\n', content_type: 'text/csv' });
    backend.verify();
  });
});

describe('printable report helpers', () => {
  it('splits a period into clipped custom months', () => {
    const months = periodMonths({ start: new Date(2026, 9, 1), end: new Date(2026, 11, 10) }, 25);
    expect(months.map((month) => [month.start.getDate(), month.start.getMonth(), month.end.getDate(), month.end.getMonth()])).toEqual([
      [1, 9, 24, 9],
      [25, 9, 24, 10],
      [25, 10, 10, 11],
    ]);
    expect(periodMonths({ start: new Date(2020, 0, 1), end: new Date(2026, 0, 1) }).length).toBe(24);
  });

  it('rounds savings rates and avoids dividing by zero', () => {
    expect(savingsRate(1000, 255)).toBe(26);
    expect(savingsRate(0, -50)).toBe(0);
  });
});

describe('import preselection', () => {
  it('picks trades for investment accounts and honours an explicit account type', () => {
    expect(presetType('investment', null)).toBe('TradeImport');
    expect(presetType('depository', null)).toBe('TransactionImport');
    expect(presetType('depository', 'QifImport')).toBe('QifImport');
    expect(presetType('depository', 'CategoryImport')).toBe('TransactionImport');
    expect(CSV_TEMPLATE_TYPES.has('QifImport')).toBe(false);
  });
});

describe('budget used in the printable report', () => {
  const rows = [
    { owner_id: null, start_date: '2026-11-25', actual_spending: '500', allocated_spending: '2000' },
    { owner_id: 'me', start_date: '2026-11-25', actual_spending: '300', allocated_spending: '1000' },
    { owner_id: 'me', start_date: '2026-10-25', actual_spending: '900', allocated_spending: '1000' },
  ];

  it('prefers the user budget of that month, then the household one', () => {
    expect(budgetUsed(rows, '2026-11-25', 'me')).toBe(30);
    expect(budgetUsed(rows, '2026-11-25', 'other')).toBe(25);
    expect(budgetUsed(rows, '2026-09-25', 'me')).toBeNull();
  });
});

describe('household expenses in the breakdown', () => {
  const period = { start: new Date(2026, 10, 1), end: new Date(2026, 10, 30) };

  it('links a category to its movements on the household accounts in the period', () => {
    expect(householdCategoryParams({ category_id: 'cat-1', account_ids: ['home-1', 'home-2'] }, period)).toEqual({
      category: 'cat-1',
      account: 'home-1,home-2',
      from: '2026-11-01',
      to: '2026-11-30',
    });
  });

  it('links movements without category to the uncategorized filter', () => {
    expect(householdCategoryParams({ category_id: null, account_ids: ['home-1'] }, period)['category']).toBe('uncategorized');
  });
});
