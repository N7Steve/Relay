import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Api } from '../core/api';
import { type Holding, latestHoldings } from '../core/investments';

describe('Api.write', () => {
  it('adds a fresh idempotency key to write operations only', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const api = TestBed.inject(Api);
    const backend = TestBed.inject(HttpTestingController);

    const write = api.write('skip_scheduled_date', { scheduled_payment_id: 'p', scheduled_date: '2026-11-30' });
    const writeRequest = backend.expectOne('/api/v1/actions/skip_scheduled_date');
    expect(writeRequest.request.body.arguments.idempotency_key).toMatch(/^web-/);
    writeRequest.flush({});
    await write;

    const read = api.action('get_profile');
    const readRequest = backend.expectOne('/api/v1/actions/get_profile');
    expect(readRequest.request.body.arguments).toEqual({});
    readRequest.flush({});
    await read;
    backend.verify();
  });
});
import { describeCondition } from './rules';

function holding(id: string, date: string, qty: string, security = 'VWCE', account = 'broker'): Holding {
  return {
    id,
    date,
    qty,
    price: '',
    amount: '',
    currency: 'EUR',
    avg_cost: null,
    account: { id: account, name: account },
    security: { id: security, ticker: security, name: security },
  };
}

describe('latestHoldings', () => {
  it('keeps the newest row per account and security and drops closed positions', () => {
    const rows = latestHoldings([
      holding('a1', '2026-11-28', '10'),
      holding('a2', '2026-11-30', '12'),
      holding('b1', '2026-11-30', '0', 'BTC'),
      holding('c1', '2026-11-29', '5', 'VWCE', 'other'),
    ]);
    expect(rows.map((row) => row.id).sort()).toEqual(['a2', 'c1']);
  });
});

describe('describeCondition', () => {
  it('reads simple and compound conditions in Spanish', () => {
    expect(
      describeCondition({ condition_type: 'transaction_name', operator: 'like', value: 'Mercadona', sub_conditions: [] }),
    ).toBe('descripción contiene «Mercadona»');
    expect(
      describeCondition({
        condition_type: 'compound',
        operator: 'or',
        value: null,
        sub_conditions: [
          { condition_type: 'transaction_amount', operator: '>', value: '100', sub_conditions: [] },
          { condition_type: 'transaction_merchant', operator: 'is_null', value: null, sub_conditions: [] },
        ],
      }),
    ).toBe('importe mayor que «100» o comercio está vacío');
  });
});
