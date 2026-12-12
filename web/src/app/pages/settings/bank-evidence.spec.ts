import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, type TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BankEvidenceSection } from './bank-evidence';

function action(backend: HttpTestingController, operation: string): TestRequest {
  return backend.expectOne(`/api/v1/actions/${operation}`);
}

async function settle(fixture: { whenStable(): Promise<unknown> }): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
  }
}

describe('BankEvidenceSection', () => {
  it('shows Enable Banking connections, bank accounts and associates them as evidence without creating Relay accounts', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const backend = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(BankEvidenceSection);
    fixture.autoDetectChanges();
    await settle(fixture);

    action(backend, 'list_bank_evidence_sources').flush({ data: [], pagination: { page: 1, per_page: 100, total_count: 0, next_page: null } });
    action(backend, 'list_accounts').flush({
      data: [
        {
          id: 'acct-1',
          name: 'Cuenta Nómina',
          currency: 'EUR',
          accountable_type: 'Depository',
          status: 'active',
          archived: false,
          financial_treatment: 'included',
          institution_name: 'BBVA',
          balance: '1000',
          capabilities: { read: true, write: true },
          family_managed: false,
          owner_id: 'user-1',
        },
      ],
      pagination: { page: 1, per_page: 100, total_count: 1, next_page: null },
    });
    await settle(fixture);
    action(backend, 'list_bank_connections').flush({
      data: [
        {
          id: 'conn-1',
          name: 'BBVA',
          country_code: 'ES',
          aspsp_name: 'BBVA',
          status: 'good',
          session_expires_at: '2027-04-01T00:00:00Z',
          pending_account_setup: true,
          sync_start_date: '2026-01-01',
          credentials_configured: true,
          session_valid: true,
          session_expired: false,
          needs_authorization: false,
          linked_account_count: 0,
          total_accounts_count: 1,
          last_synced_at: null,
          syncing: false,
          external_access_enabled: true,
          latest_sync: null,
        },
      ],
      pagination: { page: 1, per_page: 100, total_count: 1, next_page: null },
    });
    await settle(fixture);

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Enable Banking (evidencia bancaria automática)');
    expect(element.textContent).toContain('BBVA');
    expect(element.textContent).toContain('Asociar cuenta');
    expect(element.textContent).not.toContain('Crear cuenta nueva');

    // Expand connection to see returned bank accounts
    const toggleBtn = element.querySelector('button[aria-label="Opciones de BBVA"]') as HTMLButtonElement;
    toggleBtn.click();
    await settle(fixture);

    action(backend, 'list_bank_accounts').flush({
      data: [
        {
          id: 'eba-1',
          name: 'Cuenta Corriente BBVA',
          iban: 'ES1201820001000000000001',
          currency: 'EUR',
          account_type: 'CACC',
          product: null,
          linked: false,
          source_id: null,
          source_name: null,
          account_id: null,
          account_name: null,
        },
      ],
      pagination: { page: 1, per_page: 100, total_count: 1, next_page: null },
    });
    await settle(fixture);

    expect(element.textContent).toContain('Cuenta Corriente BBVA');
    expect(element.textContent).toContain('ES1201820001000000000001');
    expect(element.textContent).toContain('Asociar evidencia');
  });
});
