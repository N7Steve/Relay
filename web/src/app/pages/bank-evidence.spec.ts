import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, type TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { EvidenceBatch, EvidenceRecord, EvidenceSource } from '../core/bank-evidence';
import { Finance } from '../core/finance';
import { BankEvidencePage } from './bank-evidence';

const SOURCE: EvidenceSource = {
  id: 'source-1',
  name: 'BBVA nómina',
  institution_name: 'BBVA',
  account_identifier: 'ES12 •••• 0001',
  currency: 'EUR',
  archived: false,
  account_id: 'account-1',
  account_name: 'Cuenta nómina',
  owner_id: 'user-1',
  last_ingested_at: '2026-12-01T10:00:00Z',
  created_at: '2026-11-01T10:00:00Z',
  records_count: 1,
  first_booked_on: '2026-11-02',
  last_booked_on: '2026-11-02',
  batches_count: 1,
  capabilities: { read: true, manage: true },
};

const BATCH: EvidenceBatch = {
  id: 'batch-1',
  source_id: 'source-1',
  channel: 'mcp',
  credential_label: 'Agente',
  origin: 'noviembre.csv',
  submitted_by_id: 'user-1',
  submitted_by_name: 'Ana',
  period_start: null,
  period_end: null,
  first_booked_on: '2026-11-02',
  last_booked_on: '2026-11-02',
  balance_amount: '1197.6',
  balance_date: '2026-11-30',
  received_count: 2,
  inserted_count: 1,
  duplicate_count: 1,
  differing_count: 1,
  payload_sha256: 'f'.repeat(64),
  created_at: '2026-12-01T10:00:00Z',
};

const RECORD: EvidenceRecord = {
  id: 'record-1',
  source_id: 'source-1',
  account_id: 'account-1',
  batch_id: 'batch-1',
  booked_on: '2026-11-02',
  value_date: null,
  amount: '2.4',
  direction: 'debit',
  ledger_amount: '2.4',
  currency: 'EUR',
  description: 'CAFE CENTRAL',
  counterparty_name: null,
  counterparty_account: null,
  remittance_information: null,
  bank_reference: 'R-1',
  bank_transaction_code: null,
  merchant_category_code: null,
  balance_after: '1197.6',
  original_amount: null,
  original_currency: null,
  exchange_rate: null,
  identity_key: 'a'.repeat(64),
  content_digest: 'b'.repeat(64),
  recorded_at: '2026-12-01T10:00:00Z',
};

function action(backend: HttpTestingController, operation: string): TestRequest {
  return backend.expectOne(`/api/v1/actions/${operation}`);
}

async function settle(fixture: { whenStable(): Promise<unknown> }): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
  }
}

describe('BankEvidencePage', () => {
  it('shows the source, its movements, their detail and where each batch came from', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    TestBed.inject(Finance).accounts.set([]);
    const backend = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(BankEvidencePage);
    fixture.componentRef.setInput('id', 'source-1');
    fixture.autoDetectChanges();
    await settle(fixture);

    action(backend, 'get_bank_evidence_source').flush(SOURCE);
    action(backend, 'list_bank_evidence_batches').flush({ data: [BATCH], pagination: { page: 1, per_page: 25, total_count: 1, next_page: null } });
    await settle(fixture);
    const search = action(backend, 'search_bank_evidence');
    expect(search.request.body.arguments).toEqual({ source_id: 'source-1', order: 'desc', page: 1, per_page: 50 });
    search.flush({ data: [RECORD], pagination: { page: 1, per_page: 50, total_count: 1, next_page: null } });
    await settle(fixture);

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent).toContain('BBVA nómina');
    expect(element.textContent).toContain('Cuenta nómina');
    expect(element.textContent).toContain('CAFE CENTRAL');
    expect(element.textContent).toContain('noviembre.csv · Agente (MCP) «Agente» · Ana');
    expect(element.textContent).toContain('1 con datos distintos, conservado el original');

    (element.querySelector('button.record') as HTMLButtonElement).click();
    await settle(fixture);
    action(backend, 'get_bank_evidence_record').flush({
      ...RECORD,
      raw: { concepto: 'CAFE CENTRAL' },
      integrity: { content_digest_verified: true },
      batch: BATCH,
    });
    await settle(fixture);
    expect(element.textContent).toContain('Contenido verificado');
    expect(element.textContent).toContain('"concepto": "CAFE CENTRAL"');
  });
});
