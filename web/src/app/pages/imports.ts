import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { Icon } from '../shared/icon';
import { type ImportRecord, ImportsApi, importTypeInfo, statusInfo } from './imports/api';
import { ImportDetailView } from './imports/import-detail';
import { NewImport } from './imports/new-import';
import { SECTION_STYLES, formatDateTime } from './settings/shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton, toneVar } from './settings/ui';

type Filter = 'all' | 'pending' | 'complete' | 'failed';

/** Imports per page of the history. */
export const IMPORTS_PAGE_SIZE = 10;

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'pending', label: 'En preparación' },
  { id: 'complete', label: 'Completadas' },
  { id: 'failed', label: 'Con errores' },
];

export function matchesFilter(item: Pick<ImportRecord, 'status'>, filter: Filter): boolean {
  switch (filter) {
    case 'pending':
      return item.status === 'pending' || item.status === 'importing' || item.status === 'reverting';
    case 'complete':
      return item.status === 'complete';
    case 'failed':
      return item.status === 'failed' || item.status === 'revert_failed';
    default:
      return true;
  }
}

/**
 * Imports inside settings: the history with status, and the whole classic
 * flow (new import → configure → review → map → confirm, revert). The open
 * import lives in the URL (?section=imports&import=<id>|new).
 */
@Component({
  selector: 'relay-imports',
  imports: [Icon, SettingsHead, CardHead, Callout, SettingsSkeleton, NewImport, ImportDetailView],
  styles: [
    SECTION_STYLES,
    `
      .filters { display: flex; gap: 6px; flex-wrap: wrap; }
      .chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border: 1px solid var(--border-secondary); border-radius: 999px;
        font-size: 13px; color: var(--text-secondary); background-color: transparent; cursor: pointer; }
      .chip[aria-pressed='true'] { color: var(--text-primary); border-color: var(--text-primary); font-weight: var(--font-weight-medium); }
      .chip em { font-style: normal; color: var(--text-subdued); }
      .list { display: flex; flex-direction: column; margin: 0 -16px -16px; }
      .item { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto 16px; align-items: center; gap: 14px; padding: 12px 16px;
        border: 0; border-top: 1px solid var(--border-primary); text-align: left; color: var(--text-primary); background-color: transparent; cursor: pointer;
        transition: background-color 120ms ease; }
      .item:first-child { border-top: 0; }
      .item:hover { background-color: var(--color-container-hover); }
      .item-icon { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px; font-size: 18px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 13%, transparent); }
      .item-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .item-text strong { font-size: 14px; font-weight: var(--font-weight-semibold); }
      .item-text small { font-size: 12.5px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .item-text .err { color: var(--color-red-500); }
      .rows-count { font-size: 13px; font-variant-numeric: tabular-nums; color: var(--text-secondary); }
      .status { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; border-radius: 999px; font-size: 12px;
        font-weight: var(--font-weight-medium); color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
      .status relay-icon { font-size: 13px; }
      .chev { color: var(--text-subdued); }
      .pager { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: -16px; padding: 10px 16px;
        border-top: 1px solid var(--border-primary); font-size: 13px; color: var(--text-secondary); }
      .pager-buttons { display: flex; align-items: center; gap: 6px; }
      .pager-buttons span { min-width: 4.5em; text-align: center; font-variant-numeric: tabular-nums; }
      .list:has(+ .pager) { margin-bottom: 0; }
      .empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 36px 16px; text-align: center; }
      .empty-state .item-icon { width: 56px; height: 56px; font-size: 26px; border-radius: 16px; }
      .empty-state strong { font-size: 16px; font-weight: var(--font-weight-semibold); }
      .empty-state p { max-width: 46ch; font-size: 13px; color: var(--text-secondary); }
      @media (max-width: 640px) { .item { grid-template-columns: auto minmax(0, 1fr) auto; } .rows-count, .chev { display: none; } }
    `,
  ],
  template: `
    <relay-settings-head icon="file-up" tone="blue" title="Importaciones"
      subtitle="Trae movimientos, cuentas, categorías o reglas desde CSV, otras aplicaciones o una copia de Relay.">
      @if (view() !== 'new') {
        <button type="button" class="button button--primary" (click)="open('new')"><relay-icon name="plus" />Nueva importación</button>
      }
    </relay-settings-head>

    @switch (view()) {
      @case ('new') {
        <div style="display: flex; align-items: center; gap: 8px">
          <button type="button" class="button button--secondary button--small" (click)="open(null)"><relay-icon name="arrow-left" />Volver</button>
          <span class="muted small">Elige qué vas a importar</span>
        </div>
        <relay-new-import (created)="open($event); reload()" />
      }
      @case ('detail') {
        <relay-import-detail [importId]="openId()!" (back)="open(null); reload()" (deleted)="open(null); reload()" />
      }
      @default {
        @if (error(); as message) {
          <relay-callout kind="danger">{{ message }}</relay-callout>
        }
        @if (imports(); as items) {
          <div class="kv">
            <div class="tone-blue"><span class="k">Importaciones</span><span class="v">{{ items.length }}</span></div>
            <div><span class="k">Filas importadas</span><span class="v">{{ importedRows() }}</span></div>
            <div><span class="k">En preparación</span><span class="v" [style.color]="pendingCount() ? 'var(--color-orange-500)' : ''">{{ pendingCount() }}</span></div>
            <div><span class="k">Con errores</span><span class="v" [style.color]="failedCount() ? 'var(--color-red-500)' : ''">{{ failedCount() }}</span></div>
          </div>
          @if (pendingCount()) {
            <relay-callout kind="warning" icon="pencil-line">Tienes {{ pendingCount() }} importación(es) sin terminar; ábrelas para continuar donde lo dejaste.</relay-callout>
          }
          <section class="card">
            <relay-card-head icon="list-checks" tone="blue" title="Historial" [count]="visible().length" [divided]="true">
              <div class="filters" role="group" aria-label="Filtrar importaciones">
                @for (option of filters; track option.id) {
                  <button type="button" class="chip" [attr.aria-pressed]="filter() === option.id" (click)="filter.set(option.id); page.set(0)">
                    {{ option.label }} <em>{{ count(option.id) }}</em>
                  </button>
                }
              </div>
            </relay-card-head>
            <div class="list">
              @for (item of pageItems(); track item.id) {
                <button type="button" class="item" [style.--tone]="tone(item.type)" (click)="open(item.id)">
                  <span class="item-icon" aria-hidden="true"><relay-icon [name]="info(item.type).icon" /></span>
                  <span class="item-text">
                    <strong>{{ info(item.type).label }}</strong>
                    <small>{{ dateTime(item.created_at) }}{{ accountName(item.account_id) ? ' · ' + accountName(item.account_id) : '' }}
                      @if (item.error) {<span class="err"> · {{ item.error }}</span>}</small>
                  </span>
                  <span class="rows-count">{{ item.rows_count ?? 0 }} filas</span>
                  <span class="status" [style.--tone]="statusTone(item.status)">
                    <relay-icon [name]="status(item.status).icon" [class.spin]="item.status === 'importing' || item.status === 'reverting'" />{{ status(item.status).label }}
                  </span>
                  <relay-icon name="chevron-right" class="chev" />
                </button>
              } @empty {
                <div class="empty-state" style="--tone: var(--color-blue-500)">
                  <span class="item-icon"><relay-icon name="file-up" /></span>
                  <strong>{{ items.length ? 'Nada en este filtro' : 'Aún no has importado nada' }}</strong>
                  <p>Sube el extracto de tu banco en CSV, un archivo QIF o una copia de Relay y revisa cada fila antes de guardarla.</p>
                  @if (!items.length) {
                    <button type="button" class="button button--primary" (click)="open('new')"><relay-icon name="plus" />Nueva importación</button>
                  }
                </div>
              }
            </div>
            @if (pages() > 1) {
              <nav class="pager" aria-label="Páginas del historial">
                <span>{{ range() }} de {{ visible().length }}</span>
                <span class="pager-buttons">
                  <button type="button" class="icon-button" aria-label="Más recientes" [disabled]="page() === 0" (click)="page.set(page() - 1)">
                    <relay-icon name="chevron-left" />
                  </button>
                  <span>{{ page() + 1 }} / {{ pages() }}</span>
                  <button type="button" class="icon-button" aria-label="Más antiguas" [disabled]="page() >= pages() - 1" (click)="page.set(page() + 1)">
                    <relay-icon name="chevron-right" />
                  </button>
                </span>
              </nav>
            }
          </section>
        } @else {
          <relay-settings-skeleton shape="stats:4 card:4" />
        }
      }
    }
  `,
})
export class ImportsPage {
  private readonly api = inject(ImportsApi);
  private readonly finance = inject(Finance);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly filters = FILTERS;
  protected readonly filter = signal<Filter>('all');
  protected readonly imports = signal<ImportRecord[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly dateTime = formatDateTime;
  protected readonly info = importTypeInfo;
  protected readonly status = statusInfo;
  protected readonly openId = toSignal(this.route.queryParamMap.pipe(map((params) => params.get('import'))), { initialValue: null });
  protected readonly view = computed(() => (this.openId() === 'new' ? 'new' : this.openId() ? 'detail' : 'list'));
  /** Newest first. */
  protected readonly visible = computed(() =>
    (this.imports() ?? [])
      .filter((item) => matchesFilter(item, this.filter()))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
  );
  protected readonly page = signal(0);
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.visible().length / IMPORTS_PAGE_SIZE)));
  protected readonly pageItems = computed(() => {
    const page = Math.min(this.page(), this.pages() - 1);
    return this.visible().slice(page * IMPORTS_PAGE_SIZE, (page + 1) * IMPORTS_PAGE_SIZE);
  });
  protected readonly range = computed(() => {
    const page = Math.min(this.page(), this.pages() - 1);
    const first = page * IMPORTS_PAGE_SIZE + 1;
    return `${first}–${Math.min(this.visible().length, first + IMPORTS_PAGE_SIZE - 1)}`;
  });
  protected readonly pendingCount = computed(() => (this.imports() ?? []).filter((item) => matchesFilter(item, 'pending')).length);
  protected readonly failedCount = computed(() => (this.imports() ?? []).filter((item) => matchesFilter(item, 'failed')).length);
  protected readonly importedRows = computed(() =>
    (this.imports() ?? [])
      .filter((item) => item.status === 'complete')
      .reduce((sum, item) => sum + (item.rows_count ?? 0), 0)
      .toLocaleString('es-ES'),
  );

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    void this.reload();
  }

  protected count(filter: Filter): number {
    return (this.imports() ?? []).filter((item) => matchesFilter(item, filter)).length;
  }

  protected tone(type: string): string {
    return toneVar(importTypeInfo(type).tone);
  }

  protected statusTone(status: string): string {
    return toneVar(statusInfo(status).tone);
  }

  protected accountName(id: string | null): string {
    return id ? (this.finance.allAccounts().find((account) => account.id === id)?.name ?? '') : '';
  }

  protected open(id: string | null): void {
    // The account preselection (?account_id=, ?type=) only applies to the new import it opened.
    void this.router.navigate([], { relativeTo: this.route, queryParams: { import: id, account_id: null, type: null }, queryParamsHandling: 'merge' });
  }

  async reload(): Promise<void> {
    try {
      this.imports.set(await this.api.list());
      this.error.set(null);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.imports.set([]);
    }
  }
}
