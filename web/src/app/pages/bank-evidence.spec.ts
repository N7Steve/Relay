import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, type TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { EvidenceBatch, EvidenceRecord, EvidenceSource } from '../core/bank-evidence';
import { Finance } from '../core/finance';
import { PollTimer } from '../core/poll';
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
  latest_balance: { amount: '1197.6', currency: 'EUR', date: '2026-11-30', origin: 'batch' },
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
    expect(element.querySelector('h1')?.textContent).toContain('Cuenta nómina');
    expect(element.textContent).toContain('Cuenta nómina');
    expect(element.querySelector('.overview-balance')?.textContent).toContain('1197,60');
    expect(element.textContent).toContain('Últimos movimientos del banco');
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

  it('shows Enable Banking connection status, expiry, sync action and expired reauthorization CTA', async () => {
    const poll = vi.spyOn(PollTimer.prototype, 'schedule').mockImplementation(() => {});
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    TestBed.inject(Finance).accounts.set([]);
    const backend = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(BankEvidencePage);
    fixture.componentRef.setInput('id', 'source-1');
    fixture.autoDetectChanges();
    await settle(fixture);

    const connectedSource: EvidenceSource = {
      ...SOURCE,
      bank_connection: {
        bank_item_id: 'item-1',
        bank_account_id: 'eba-1',
        bank_account_name: 'Cuenta BBVA',
        iban: 'ES1201820001000000000001',
        aspsp_name: 'BBVA',
        country_code: 'ES',
        status: 'requires_update',
        session_valid: true,
        session_expired: false,
        needs_authorization: true,
        session_expires_at: '2027-03-15T10:00:00Z',
        sync_start_date: '2026-01-01',
        last_synced_at: '2026-12-10T08:30:00Z',
        syncing: false,
        external_access_enabled: true,
        can_manage_connection: true,
        latest_sync: { id: 'sync-1', status: 'completed', completed_at: '2026-12-10T08:30:00Z', failed: false, error: null, stats: null },
      },
    };

    action(backend, 'get_bank_evidence_source').flush(connectedSource);
    action(backend, 'list_bank_evidence_batches').flush({ data: [BATCH], pagination: { page: 1, per_page: 25, total_count: 1, next_page: null } });
    await settle(fixture);
    action(backend, 'search_bank_evidence').flush({ data: [RECORD], pagination: { page: 1, per_page: 50, total_count: 1, next_page: null } });
    await settle(fixture);

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Configuración de la conexión bancaria');
    expect(element.textContent).toContain('Acceso pendiente de comprobar');
    expect(element.textContent).toContain('•••• 0001');
    expect(element.textContent).toContain('Sin detalle de descarga');
    expect(element.textContent).toContain('Desvincular banco');

    const syncButton = Array.from(element.querySelectorAll('button')).find((b) => b.textContent?.includes('Comprobar acceso y descargar')) as HTMLButtonElement;
    syncButton.click();
    await settle(fixture);
    const syncReq = action(backend, 'sync_bank_evidence_source');
    expect(syncReq.request.body.arguments).toMatchObject({ source_id: 'source-1' });
    syncReq.flush({ id: 'sync-2', status: 'pending' });
    await settle(fixture);

    action(backend, 'get_bank_evidence_source').flush({
      ...connectedSource,
      bank_connection: {
        ...connectedSource.bank_connection!, syncing: true,
        latest_sync: { id: 'sync-2', status: 'pending', completed_at: null, failed: false, error: null, stats: null },
      },
    });
    action(backend, 'list_bank_evidence_batches').flush({ data: [BATCH], pagination: { page: 1, per_page: 25, total_count: 1, next_page: null } });
    await settle(fixture);
    action(backend, 'search_bank_evidence').flush({ data: [RECORD], pagination: { page: 1, per_page: 50, total_count: 1, next_page: null } });
    await settle(fixture);
    expect(element.textContent).toContain('En cola');

    const [refreshSync] = poll.mock.calls.at(-1)!;
    poll.mockRestore();
    refreshSync();
    await settle(fixture);
    action(backend, 'get_bank_evidence_source').flush({
      ...connectedSource,
      bank_connection: {
        ...connectedSource.bank_connection!, session_valid: false, session_expired: true, needs_authorization: true,
        latest_sync: {
          id: 'sync-2', status: 'failed', completed_at: null, failed_at: '2026-12-13T23:55:52Z', failed: true, error: 'Descarga incompleta',
          stats: { outcome: 'partial', overlapping: true, account_result: { outcome: 'failed', http_status: 401 } },
        },
      },
    });
    await settle(fixture);
    action(backend, 'list_bank_evidence_batches').flush({ data: [BATCH], pagination: { page: 1, per_page: 25, total_count: 1, next_page: null } });
    await settle(fixture);
    action(backend, 'search_bank_evidence').flush({ data: [RECORD], pagination: { page: 1, per_page: 50, total_count: 1, next_page: null } });
    await settle(fixture);

    expect(element.textContent).toContain('Reautorización necesaria');
    expect(element.textContent).toContain('Reautorizar acceso');
    expect(element.textContent).toContain('Parcial');
    expect(element.textContent).toContain('HTTP 401');
    expect(element.textContent).toContain('Coincidió con otra sincronización');
  });
});
