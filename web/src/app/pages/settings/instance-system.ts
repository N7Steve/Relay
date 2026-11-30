import { Component, type OnDestroy, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { Icon } from '../../shared/icon';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES, formatDateTime } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

export interface SystemHealth {
  healthy: boolean;
  reason: 'redis_unreachable' | 'no_worker_processes' | 'stale_heartbeat' | 'queue_backed_up' | null;
  processes_count: number;
  last_heartbeat_at: string | null;
  max_queue_latency: number;
  enqueued_count: number;
  failed_count: number;
  processed_count: number;
  retry_count: number;
  queues: { name: string; size: number; latency: number }[];
}

export type Liveness = 'running' | 'unknown' | 'queued' | 'recent' | 'stuck';

export interface ConsoleOperation {
  id: string;
  record_type: string;
  type: string;
  syncable_type: string | null;
  family_name: string | null;
  status: string;
  updated_at: string;
  liveness: Liveness;
  cancellable: boolean;
  action: 'mark_stale' | 'release_claim' | 'mark_failed';
}

export interface JobsConsole {
  redis_error: boolean;
  scan_complete: boolean;
  stats: { processes: number; busy: number; enqueued: number; retry_size: number; dead_size: number; scheduled_size: number } | null;
  queues: { name: string; size: number; latency: number }[];
  operations: ConsoleOperation[];
}

export interface DebugEntry {
  id: string;
  created_at: string;
  level: string;
  category: string;
  source: string;
  message: string;
  provider_key: string | null;
  family_id: string | null;
  account_id: string | null;
  user_id: string | null;
  account_provider_id: string | null;
  metadata: Record<string, unknown>;
}

interface DebugPage {
  data: DebugEntry[];
  pagination: { page: number; per_page: number; total_count: number; total_pages: number };
  filters: { categories: string[]; levels: string[]; sources: string[]; provider_keys: string[] };
}

export const HEALTH_REASONS: Record<string, string> = {
  redis_unreachable: 'No se puede conectar con Redis: las tareas en segundo plano no se están procesando.',
  no_worker_processes: 'No hay ningún proceso de Sidekiq en marcha: las sincronizaciones e importaciones no avanzan.',
  stale_heartbeat: 'Los procesos de Sidekiq no dan señales de vida desde hace un rato.',
  queue_backed_up: 'Las colas acumulan retraso: las tareas tardan más de lo normal en empezar.',
};

export const LIVENESS: Record<Liveness, { label: string; tone: string }> = {
  running: { label: 'En ejecución', tone: 'tone-green' },
  unknown: { label: 'Desconocido', tone: 'tone-gray' },
  queued: { label: 'En cola', tone: 'tone-blue' },
  recent: { label: 'Actividad reciente', tone: 'tone-gray' },
  stuck: { label: 'Atascado', tone: 'tone-orange' },
};

const ACTIONS = { mark_stale: 'Marcar como caducada', release_claim: 'Liberar', mark_failed: 'Marcar como fallida' };

const SHARED = `
  .queues { display: flex; flex-wrap: wrap; gap: 6px; }
  .queues .tag-soft { font-family: var(--font-mono); }
  .stat-tile .v { font-size: 18px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
`;

/** System health (classic /admin/system_health): whether the background worker is alive. Super administrators only. */
@Component({
  selector: 'relay-settings-health',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [Icon, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [SECTION_STYLES, SHARED],
  template: `
    <relay-settings-head icon="heart-pulse" tone="red" title="Salud del sistema" subtitle="Estado de los procesos en segundo plano (Sidekiq) que sincronizan, importan y exportan.">
      <button type="button" class="button button--outline" [disabled]="feedback.busy()" (click)="refresh()"><relay-icon name="refresh-cw" />Comprobar</button>
    </relay-settings-head>
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="tiles:4 card:1 tiles:4" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (health(); as current) {
      @if (!current.healthy) {
        <relay-callout kind="warning" icon="triangle-alert">{{ reason(current.reason) }}</relay-callout>
      }
      <section class="card">
        <relay-card-head icon="activity" [tone]="current.healthy ? 'green' : 'orange'" title="Estado" subtitle="Comprobado ahora mismo, sin caché." />
        <div class="kv">
          <div><span class="k">Estado</span><span class="v" [class.ok]="current.healthy" [class.warn]="!current.healthy">{{ current.healthy ? 'Correcto' : 'Con problemas' }}</span></div>
          <div><span class="k">Procesos</span><span class="v">{{ current.processes_count }}</span></div>
          <div><span class="k">Último latido</span><span class="v">{{ current.last_heartbeat_at ? dateTime(current.last_heartbeat_at) : 'Nunca' }}</span></div>
          <div><span class="k">Retraso máximo</span><span class="v">{{ current.max_queue_latency }} s</span></div>
        </div>
      </section>
      <section class="card">
        <relay-card-head icon="list-checks" tone="indigo" title="Contadores" subtitle="Totales acumulados de Sidekiq desde el último reinicio de Redis." />
        <div class="kv">
          <div><span class="k">En cola</span><span class="v">{{ current.enqueued_count }}</span></div>
          <div><span class="k">Reintentos</span><span class="v">{{ current.retry_count }}</span></div>
          <div><span class="k">Fallidas</span><span class="v">{{ current.failed_count }}</span></div>
          <div><span class="k">Procesadas</span><span class="v">{{ current.processed_count }}</span></div>
        </div>
        @if (current.queues.length) {
          <div class="queues">
            @for (queue of current.queues; track queue.name) {
              <span class="tag-soft">{{ queue.name }} · {{ queue.size }} · {{ queue.latency }} s</span>
            }
          </div>
        }
      </section>
    }
  `,
})
export class HealthSection {
  private readonly api = inject(Api);
  protected readonly feedback = new Feedback();
  protected readonly health = signal<SystemHealth | null>(null);
  protected readonly dateTime = formatDateTime;

  constructor() {
    void this.feedback.load(() => this.load());
  }

  protected reason(key: string | null): string {
    return (key && HEALTH_REASONS[key]) || 'El sistema no está sano.';
  }

  protected async refresh(): Promise<void> {
    await this.feedback.run(null, () => this.load());
  }

  private async load(): Promise<void> {
    this.health.set(await this.api.get<SystemHealth>('/instance_system/health'));
  }
}

/** Background jobs console (classic /settings/background_jobs), refreshed every 10 s. Super administrators only. */
@Component({
  selector: 'relay-settings-jobs',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [Icon, ConfirmDialog, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [SECTION_STYLES, SHARED],
  template: `
    <relay-settings-head icon="list-checks" tone="green" title="Trabajos en segundo plano"
      subtitle="Operaciones en curso de todos los hogares. Si un trabajo murió sin terminar, márcalo como perdido para desbloquearlo." />
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="tiles:6 card:4" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }
    @if (console(); as current) {
      @if (current.redis_error || !current.stats) {
        <relay-callout kind="warning" icon="triangle-alert">No se puede consultar Redis: no se sabe qué trabajos siguen vivos y no se puede marcar ninguno como perdido.</relay-callout>
      } @else {
        <div class="stat-grid">
          <div class="stat-tile"><span><span class="v">{{ current.stats.processes }}</span><small>Procesos</small></span></div>
          <div class="stat-tile"><span><span class="v">{{ current.stats.busy }}</span><small>Trabajando</small></span></div>
          <div class="stat-tile"><span><span class="v">{{ current.stats.enqueued }}</span><small>En cola</small></span></div>
          <div class="stat-tile"><span><span class="v">{{ current.stats.retry_size }}</span><small>Reintentos</small></span></div>
          <div class="stat-tile"><span><span class="v">{{ current.stats.scheduled_size }}</span><small>Programadas</small></span></div>
          <div class="stat-tile"><span><span class="v">{{ current.stats.dead_size }}</span><small>Muertas</small></span></div>
        </div>
        @if (current.queues.length) {
          <div class="queues">
            @for (queue of current.queues; track queue.name) {
              <span class="tag-soft">{{ queue.name }} · {{ queue.size }} · {{ queue.latency }} s</span>
            }
          </div>
        }
        @if (!current.scan_complete) {
          <relay-callout kind="info">La cola es demasiado larga para revisarla entera: ningún trabajo se puede marcar como perdido hasta que baje.</relay-callout>
        }
      }
      <section class="card">
        <relay-card-head icon="loader-circle" tone="indigo" title="Operaciones en curso" [count]="current.operations.length" [divided]="true" />
        <div class="set-list">
          @for (operation of current.operations; track operation.id) {
            <div class="set-row" [class]="'set-row ' + liveness(operation).tone">
              <span class="set-icon"><relay-icon [name]="operation.liveness === 'stuck' ? 'triangle-alert' : operation.liveness === 'running' ? 'loader-circle' : 'hourglass'" /></span>
              <span class="set-text">
                <strong>{{ label(operation) }} <span class="tag-soft">{{ liveness(operation).label }}</span></strong>
                <small>{{ operation.family_name || '—' }} · {{ operation.status }} · última actividad {{ dateTime(operation.updated_at) }} · {{ operation.id.slice(0, 8) }}</small>
              </span>
              <span class="set-control">
                @if (operation.cancellable) {
                  <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()" (click)="cancelling.set(operation)">{{ action(operation) }}</button>
                }
              </span>
            </div>
          } @empty {
            <p class="empty" style="padding: 14px 16px">No hay operaciones en curso.</p>
          }
        </div>
      </section>
    }
    @if (cancelling(); as operation) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Marcar el trabajo como perdido?" [action]="action(operation)" [busy]="feedback.busy()"
        body="Úsalo solo si el trabajo murió: el registro dejará de aparecer como en curso para que el hogar pueda reintentarlo. Queda anotado en el registro de depuración."
        (confirmed)="cancel(operation)" (cancelled)="cancelling.set(null)" />
    }
  `,
})
export class JobsSection implements OnDestroy {
  private readonly api = inject(Api);
  protected readonly feedback = new Feedback();
  protected readonly console = signal<JobsConsole | null>(null);
  protected readonly cancelling = signal<ConsoleOperation | null>(null);
  protected readonly dateTime = formatDateTime;
  private readonly timer = setInterval(() => void this.load().catch(() => undefined), 10_000);

  constructor() {
    void this.feedback.load(() => this.load());
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }

  protected liveness(operation: ConsoleOperation): { label: string; tone: string } {
    return LIVENESS[operation.liveness];
  }

  protected label(operation: ConsoleOperation): string {
    return operation.record_type === 'Sync' ? `Sincronización (${operation.syncable_type})` : operation.type;
  }

  protected action(operation: ConsoleOperation): string {
    return ACTIONS[operation.action];
  }

  protected async cancel(operation: ConsoleOperation): Promise<void> {
    const ok = await this.feedback.run('Trabajo marcado como perdido', async () => {
      await this.api.post(`/instance_system/background_jobs/${operation.record_type}/${operation.id}/cancel`);
      await this.load();
    });
    if (ok) this.cancelling.set(null);
  }

  private async load(): Promise<void> {
    this.console.set(await this.api.get<JobsConsole>('/instance_system/background_jobs'));
  }
}

/** Debug log (classic /settings/debug) with its filters. Super administrators only. */
@Component({
  selector: 'relay-settings-debug',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [FormsModule, Icon, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      .filters { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; }
      .entry { display: flex; flex-direction: column; gap: 4px; padding: 11px 16px 11px 18px; border-top: 1px solid var(--border-primary); box-shadow: inset 3px 0 0 var(--tone); }
      .entry:first-child { border-top: 0; }
      .entry small { color: var(--text-secondary); }
      .mono { font-family: var(--font-mono); font-size: 12px; white-space: pre-wrap; word-break: break-word; }
      .entry summary { cursor: pointer; font-size: 12px; color: var(--text-secondary); }
      .pager { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; color: var(--text-secondary); }
    `,
  ],
  template: `
    <relay-settings-head icon="bug" tone="gray" title="Depuración" subtitle="Registro de avisos y errores de todo el servidor: sincronizaciones, importaciones y tareas." />
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="card:2 card:6" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    <section class="card">
      <form class="filters" (ngSubmit)="search(1)">
        <select class="form-field__input" name="level" aria-label="Nivel" [(ngModel)]="filters.level">
          <option value="">Todos los niveles</option>
          @for (option of options()?.levels ?? []; track option) { <option [value]="option">{{ option }}</option> }
        </select>
        <select class="form-field__input" name="category" aria-label="Categoría" [(ngModel)]="filters.category">
          <option value="">Todas las categorías</option>
          @for (option of options()?.categories ?? []; track option) { <option [value]="option">{{ option }}</option> }
        </select>
        <select class="form-field__input" name="source" aria-label="Origen" [(ngModel)]="filters.source">
          <option value="">Todos los orígenes</option>
          @for (option of options()?.sources ?? []; track option) { <option [value]="option">{{ option }}</option> }
        </select>
        <select class="form-field__input" name="provider" aria-label="Proveedor" [(ngModel)]="filters.provider_key">
          <option value="">Todos los proveedores</option>
          @for (option of options()?.provider_keys ?? []; track option) { <option [value]="option">{{ option }}</option> }
        </select>
        <input class="form-field__input" type="date" name="start" aria-label="Desde" [(ngModel)]="filters.start_date" />
        <input class="form-field__input" type="date" name="end" aria-label="Hasta" [(ngModel)]="filters.end_date" />
        <input class="form-field__input" name="family" aria-label="ID del hogar" placeholder="ID del hogar" [(ngModel)]="filters.family_id" />
        <span class="actions">
          <button type="button" class="button button--secondary" (click)="reset()">Limpiar</button>
          <button type="submit" class="button button--primary" [disabled]="feedback.busy()">Filtrar</button>
        </span>
      </form>
    </section>
    @if (page(); as current) {
      <section class="card">
        <relay-card-head icon="list" tone="gray" title="Entradas" [count]="current.pagination.total_count" [divided]="true" />
        <div class="set-list">
          @for (entry of current.data; track entry.id) {
            <div class="entry" [style.--tone]="tone(entry.level)">
              <small><span class="tag-soft">{{ entry.level }}</span> {{ entry.category }} · {{ entry.source }} · {{ dateTime(entry.created_at) }}</small>
              <span class="mono">{{ entry.message }}</span>
              <details>
                <summary>Contexto y metadatos</summary>
                <span class="mono">proveedor: {{ entry.provider_key || '—' }} · hogar: {{ entry.family_id || '—' }} · cuenta: {{ entry.account_id || '—' }} · usuario: {{ entry.user_id || '—' }}
{{ json(entry.metadata) }}</span>
              </details>
            </div>
          } @empty {
            <p class="empty" style="padding: 14px 16px">No hay entradas con estos filtros.</p>
          }
        </div>
      </section>
      @if (current.pagination.total_pages > 1) {
        <div class="pager">
          <button type="button" class="button button--outline button--small" [disabled]="feedback.busy() || current.pagination.page <= 1" (click)="search(current.pagination.page - 1)">
            <relay-icon name="chevron-left" />Anterior</button>
          <span>Página {{ current.pagination.page }} de {{ current.pagination.total_pages }}</span>
          <button type="button" class="button button--outline button--small" [disabled]="feedback.busy() || current.pagination.page >= current.pagination.total_pages"
            (click)="search(current.pagination.page + 1)">Siguiente<relay-icon name="chevron-right" /></button>
        </div>
      }
    }
  `,
})
export class DebugSection {
  private readonly api = inject(Api);
  protected readonly feedback = new Feedback();
  protected readonly page = signal<DebugPage | null>(null);
  protected readonly options = signal<DebugPage['filters'] | null>(null);
  protected readonly dateTime = formatDateTime;
  protected filters = { level: '', category: '', source: '', provider_key: '', start_date: '', end_date: '', family_id: '' };

  constructor() {
    void this.feedback.load(() => this.load(1));
  }

  protected tone(level: string): string {
    if (level === 'error') return 'var(--color-destructive)';
    if (level === 'warn' || level === 'warning') return 'var(--color-warning)';
    return 'var(--text-secondary)';
  }

  protected json(value: Record<string, unknown>): string {
    return value && Object.keys(value).length ? JSON.stringify(value, null, 2) : '';
  }

  protected async search(page: number): Promise<void> {
    await this.feedback.run(null, () => this.load(page));
  }

  protected async reset(): Promise<void> {
    this.filters = { level: '', category: '', source: '', provider_key: '', start_date: '', end_date: '', family_id: '' };
    await this.search(1);
  }

  private async load(page: number): Promise<void> {
    const result = await this.api.get<DebugPage>('/instance_system/debug_logs', { ...this.filters, page, per_page: 50 });
    this.page.set(result);
    this.options.set(result.filters);
  }
}
