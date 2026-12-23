import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, type TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ConsolidationList, KnowledgeEntry, ReviewPoint } from '../core/curation';
import type { Account } from '../core/finance';
import { Finance } from '../core/finance';
import { AccountCuration } from './accounts/curation';
import { KnowledgePage } from './knowledge';

function entry(overrides: Partial<KnowledgeEntry>): KnowledgeEntry {
  return {
    id: 'k1',
    title: 'Remuneración de Bankinter Nómina',
    status: 'hypothesis',
    topic: 'identification',
    account_id: null,
    concepts: ['LIQ. PROPIA CTA.'],
    body: 'El concepto «LIQ. PROPIA CTA.» corresponde a la remuneración.',
    examples: null,
    account_name: null,
    scope: 'global',
    version: 0,
    validated_at: null,
    last_channel: 'system',
    created_at: '2026-12-19T10:00:00Z',
    updated_at: '2026-12-19T10:00:00Z',
    capabilities: { manage: true },
    ...overrides,
  };
}

function action(backend: HttpTestingController, operation: string): TestRequest {
  return backend.expectOne(`/api/v1/actions/${operation}`);
}

async function settle(fixture: { whenStable(): Promise<unknown> }): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
  }
}

const page = (data: KnowledgeEntry[]) => ({ data, pagination: { page: 1, per_page: 100, total_count: data.length, next_page: null } });

describe('KnowledgePage', () => {
  it('lists validated knowledge and hypotheses, filters them and validates a hypothesis with its version', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    TestBed.inject(Finance).accounts.set([]);
    const backend = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(KnowledgePage);
    fixture.autoDetectChanges();
    await settle(fixture);

    const validated = entry({ id: 'k2', title: 'Supermercados: «Minicompra»', status: 'validated', topic: 'classification', concepts: ['MERCADONA'] });
    action(backend, 'search_knowledge').flush(page([entry({}), validated]));
    await settle(fixture);

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelectorAll('article.entry').length).toBe(2);
    expect(element.querySelector('.kv')?.textContent).toContain('1');
    expect(element.textContent).toContain('LIQ. PROPIA CTA.');

    const validatedFilter = [...element.querySelectorAll<HTMLButtonElement>('.segmented button')].find((button) => button.textContent?.includes('Validadas'))!;
    validatedFilter.click();
    await settle(fixture);
    expect([...element.querySelectorAll('article.entry h3')].map((node) => node.textContent)).toEqual(['Supermercados: «Minicompra»']);

    const all = [...element.querySelectorAll<HTMLButtonElement>('.segmented button')].find((button) => button.textContent?.includes('Todas'))!;
    all.click();
    await settle(fixture);
    const validate = [...element.querySelectorAll<HTMLButtonElement>('article.entry button')].find((button) => button.textContent?.includes('Validar'))!;
    validate.click();
    await settle(fixture);
    const update = action(backend, 'update_knowledge_entry');
    expect(update.request.body.arguments).toMatchObject({ entry_id: 'k1', status: 'validated', expected_version: 0 });
    update.flush(entry({ status: 'validated', version: 1 }));
    await settle(fixture);
    action(backend, 'search_knowledge').flush(page([entry({ status: 'validated', version: 1 }), validated]));
    await settle(fixture);
    expect(element.textContent).not.toContain('Validar');
  });
});

describe('AccountCuration', () => {
  const account = {
    id: 'account-1',
    name: 'Bankinter Nómina',
    currency: 'EUR',
    balance_cents: 120_050,
    capabilities: { read: true, annotate: true, write: true },
  } as unknown as Account;

  it('shows an affected consolidation with what changed, and declares a new one at the typed balance', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const backend = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AccountCuration);
    fixture.componentRef.setInput('account', account);
    fixture.autoDetectChanges();
    await settle(fixture);

    const list: ConsolidationList = {
      account_id: 'account-1',
      consolidated_through: null,
      latest_status: 'affected',
      balanced: false,
      recalculating: false,
      data: [
        {
          id: 'c1',
          account_id: 'account-1',
          as_of: '2026-11-30',
          balance: '1200.5',
          currency: 'EUR',
          balance_source: 'statement',
          notes: null,
          coverage: 'full',
          window_start: null,
          entries_count: 12,
          created_by_name: 'Ana',
          channel: 'web',
          created_at: '2026-12-01T10:00:00Z',
          status: 'affected',
          current_balance: '1195.5',
          balance_difference: '-5.0',
          balanced: false,
          changes: {
            modified_count: 1,
            deleted_count: 0,
            added_count: 0,
            modified: [{ entry_id: 'e1', transaction_id: 't1', entryable_type: 'Transaction', date: '2026-11-20', amount: '35', currency: 'EUR', name: 'Libros',
              changes: [{ field: 'amount', before: '30.0', after: '35.0' }] }],
            deleted: [],
            added: [],
            truncated: false,
          },
          capabilities: { delete: true },
        },
        {
          id: 'c0',
          account_id: 'account-1',
          as_of: '2026-10-31',
          balance: '900.0',
          currency: 'EUR',
          balance_source: 'manual',
          notes: null,
          coverage: 'full',
          window_start: null,
          entries_count: 9,
          created_by_name: 'Ana',
          channel: 'web',
          created_at: '2026-11-01T10:00:00Z',
          status: 'superseded',
          current_balance: '890.0',
          balance_difference: '-10.0',
          balanced: false,
          changes: null,
          capabilities: { delete: true },
        },
      ],
    };
    const review: ReviewPoint = { id: 'r1', account_id: 'account-1', window_start: '2026-10-01', window_end: '2026-12-19', entries_count: 40, notes: null,
      created_by_name: 'Ana', channel: 'mcp', created_at: '2026-12-19T09:00:00Z', changes: { modified_count: 2, deleted_count: 1, added_count: 0 } };
    action(backend, 'list_consolidations').flush(list);
    action(backend, 'list_review_points').flush({ data: [review], pagination: { page: 1, per_page: 20, total_count: 1, next_page: null } });
    await settle(fixture);

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('afectada por cambios posteriores');
    expect(element.textContent).toContain('Importe 30.0 → 35.0');
    expect(element.textContent).toContain('Saldo descuadrado');
    const history = element.querySelector('details')!;
    expect(history.open).toBe(false);
    expect(history.textContent).toContain('Consolidaciones anteriores (1)');
    expect(history.textContent).toContain('Sustituida');
    expect(element.textContent).toContain('2 modificados · 1 eliminados');

    const start = [...element.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Consolidar'))!;
    start.click();
    await settle(fixture);
    const balance = element.querySelector<HTMLInputElement>('input[name="balance"]')!;
    expect(balance.value).toBe('1200.50');
    balance.value = '1.195,50';
    balance.dispatchEvent(new Event('input'));
    await settle(fixture);
    const declare = [...element.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Declarar consolidada'))!;
    declare.click();
    await settle(fixture);
    const create = action(backend, 'create_consolidation');
    expect(create.request.body.arguments).toMatchObject({ account_id: 'account-1', balance: '1195.50', balance_source: 'manual' });
    expect(create.request.body.arguments.notes).toBeUndefined();
  });
});
