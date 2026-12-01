import { Component, type OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { classicUrl } from '../../core/classic';
import { isoDate } from '../../core/format';
import { Session } from '../../core/session';
import { type Backup, SettingsApi, backupDownloadUrl } from '../../core/settings';
import { CSV_FORMATS, type CsvFormat, fetchAllTransactions, saveFile, transactionsCsv } from '../../core/transaction-csv';
import { type TransactionFilters, emptyFilters, filtersToQuery } from '../../core/transaction-filters';
import { Transactions } from '../../core/transactions';
import { Icon } from '../../shared/icon';
import { TransactionFiltersBar } from '../../shared/transaction-filters';
import { SettingsAdminApi, type Statement } from './admin-api';
import { Feedback, SECTION_STYLES, formatDateTime, formatDay } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'En cola', tone: 'var(--text-secondary)' },
  processing: { label: 'Generando…', tone: 'var(--color-warning)' },
  completed: { label: 'Lista', tone: 'var(--color-success)' },
  failed: { label: 'Error', tone: 'var(--color-destructive)' },
};

/** Data: backups, CSV export with the transaction filters, statements vault and import links (classic Exportaciones). */
@Component({
  selector: 'relay-settings-data',
  host: { '[class.is-loading]': '!ready()' },
  imports: [Icon, RouterLink, SettingsHead, CardHead, Callout, SettingsSkeleton, TransactionFiltersBar],
  styles: [
    SECTION_STYLES,
    `
      .hero { flex-direction: row; align-items: center; gap: 16px; flex-wrap: wrap; padding: 20px; }
      .hero-icon { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 14px; font-size: 24px;
        color: var(--color-green-500); background-color: color-mix(in oklab, var(--color-green-500) 15%, var(--color-container)); }
      .hero-text { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 200px; }
      .hero-label { font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-secondary); }
      .hero-value { font-size: 22px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; }
      .hero-meta { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text-secondary); }
      .set-text strong .tag-soft { margin-left: 6px; vertical-align: 1px; }
      .formats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
      .format { display: flex; gap: 10px; align-items: flex-start; padding: 12px; border: 1px solid var(--border-secondary); border-radius: 12px;
        font-size: 13px; color: var(--text-secondary); cursor: pointer; }
      .format strong { display: block; font-size: 14px; font-weight: var(--font-weight-medium); color: var(--text-primary); }
      .format.on { border-color: var(--border-primary); background-color: var(--color-container-inset); }
      .format input { margin-top: 3px; }
      .export-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .export-foot p { flex: 1; min-width: 220px; font-size: 13px; color: var(--text-secondary); }
      @media (max-width: 720px) { .formats { grid-template-columns: minmax(0, 1fr); } }
      .link-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
      .link-tile { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 14px; border-radius: 14px;
        color: inherit; text-decoration: none; background-color: var(--color-container); box-shadow: var(--shadow-border-xs);
        transition: box-shadow 120ms ease, transform 120ms ease; }
      .link-tile:hover { box-shadow: var(--shadow-border-md); transform: translateY(-1px); }
      .link-icon { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px; font-size: 18px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 13%, transparent); }
      .link-go { color: var(--text-subdued); }
    `,
  ],
  template: `
    <relay-settings-head icon="database" tone="green" title="Copias y exportación" subtitle="Copias completas del hogar, exportaciones de movimientos y documentos archivados." />
    @if (!ready()) {
      <relay-settings-skeleton shape="tiles:3 label card:3 card:2 label card:3" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    @if (admin()) {
      <section class="card card--hero tone-green hero">
        <span class="hero-icon"><relay-icon name="archive" /></span>
        <div class="hero-text">
          <span class="hero-label">Última copia de seguridad</span>
          @if (backups()[0]; as last) {
            <span class="hero-value">{{ dateTime(last.created_at) }}</span>
            <span class="hero-meta"><span class="tag-soft" [style.--tone]="status(last).tone">{{ status(last).label }}</span>
              {{ backups().length }} {{ backups().length === 1 ? 'copia guardada' : 'copias guardadas' }}</span>
          } @else {
            <span class="hero-value">{{ loaded() ? 'Nunca' : '…' }}</span>
            <span class="hero-meta">Crea una copia antes de cambios importantes.</span>
          }
        </div>
        <button type="button" class="button button--primary" [disabled]="feedback.busy() || working()" (click)="createBackup()">
          <relay-icon [name]="working() ? 'loader-circle' : 'archive'" [class.spin]="working()" />{{ working() ? 'Generando…' : 'Crear copia ahora' }}
        </button>
      </section>

      <section class="card">
        <relay-card-head icon="database" tone="green" title="Copias de seguridad" subtitle="Un archivo ZIP con cuentas, movimientos, categorías, reglas y adjuntos del hogar."
          [count]="backups().length" [divided]="true" />
        <div class="set-list">
          @for (backup of backups(); track backup.id) {
            <div class="set-row" [style.--tone]="status(backup).tone">
              <span class="set-icon"><relay-icon name="archive" /></span>
              <span class="set-text">
                <strong>{{ backup.name || 'Copia del hogar' }} <span class="tag-soft">{{ status(backup).label }}</span></strong>
                <small>{{ dateTime(backup.created_at) }}</small>
              </span>
              <span class="set-control">
                @if (backup.downloadable) {
                  <a class="button button--outline button--small" [href]="download(backup.id)"><relay-icon name="download" />Descargar</a>
                }
                <button type="button" class="icon-button" [attr.aria-label]="confirming() === backup.id ? 'Confirmar borrado' : 'Eliminar copia'"
                  [disabled]="feedback.busy()" (click)="removeBackup(backup)">
                  <relay-icon [name]="confirming() === backup.id ? 'check' : 'trash-2'" />
                </button>
              </span>
            </div>
          } @empty {
            <p class="empty" style="padding: 14px 16px">{{ loaded() ? 'Todavía no hay copias.' : 'Cargando…' }}</p>
          }
        </div>
      </section>
      <relay-callout kind="warning" icon="undo-2">Para restaurar una copia, súbela en <a class="link" routerLink="/settings" [queryParams]="{ section: 'imports' }">Importaciones</a>: Relay la valida, pide confirmación y solo la restaura en un hogar vacío.</relay-callout>
    }

    <p class="group-label">Exportar</p>
    <section class="card">
      <relay-card-head icon="download" tone="blue" title="Movimientos a CSV" [divided]="true"
        subtitle="Elige qué movimientos exportar con los mismos filtros que la lista de transacciones." />
      <relay-transaction-filters [(filters)]="exportFilters" [summary]="exportSummary()" />
      <div class="formats" role="radiogroup" aria-label="Formato del archivo">
        @for (option of formats; track option.value) {
          <label class="format" [class.on]="exportFormat() === option.value">
            <input type="radio" name="csv_format" [checked]="exportFormat() === option.value" (change)="exportFormat.set(option.value)" />
            <span><strong>{{ option.label }}</strong>{{ option.hint }}</span>
          </label>
        }
      </div>
      <div class="export-foot">
        <p>Fecha, cuenta, concepto, comercio, categoría y subcategoría, etiquetas, tipo, importe con signo (ingresos en positivo), moneda y notas.</p>
        <button type="button" class="button button--primary" [disabled]="exporting() !== null || exportCount() === 0" (click)="exportCsv()">
          <relay-icon [name]="exporting() !== null ? 'loader-circle' : 'download'" [class.spin]="exporting() !== null" />{{ exporting() ?? 'Descargar CSV' }}
        </button>
      </div>
    </section>

    <p class="group-label">Documentos e importación</p>
    <section class="card">
      <relay-card-head icon="receipt" tone="orange" title="Extractos guardados" subtitle="Extractos bancarios en PDF o CSV archivados para conciliar saldos."
        [count]="statements().length" [divided]="true">
        @if (admin()) {
          <a class="button button--outline button--small" routerLink="/settings" [queryParams]="{ section: 'statements' }"><relay-icon name="archive" />Abrir la bóveda</a>
        }
      </relay-card-head>
      <div class="set-list">
        @for (statement of statements(); track statement.id) {
          <div class="set-row tone-orange">
            <span class="set-icon"><relay-icon name="receipt" /></span>
            <span class="set-text">
              <strong>{{ statement.filename || statement.account_name_hint || 'Extracto' }}</strong>
              <small>{{ statement.institution_name_hint || '' }}
                @if (statement.period_start_on) { · {{ day(statement.period_start_on) }} – {{ day(statement.period_end_on) }} }</small>
            </span>
            <span class="set-control">
              @if (admin()) {
                <a class="button button--outline button--small" routerLink="/settings" [queryParams]="{ section: 'statements' }">Abrir</a>
              }
              <button type="button" class="icon-button" [attr.aria-label]="confirming() === statement.id ? 'Confirmar borrado' : 'Eliminar extracto'"
                [disabled]="feedback.busy()" (click)="removeStatement(statement)"><relay-icon [name]="confirming() === statement.id ? 'check' : 'trash-2'" /></button>
            </span>
          </div>
        } @empty {
          <p class="empty" style="padding: 14px 16px">{{ loaded() ? 'No hay extractos guardados.' : 'Cargando…' }}</p>
        }
      </div>
    </section>

    <div class="link-tiles">
      @for (link of links; track link.label) {
        @if (link.external) {
          <a class="link-tile" [class]="'link-tile ' + link.tone" [href]="classic(link.path)">
            <span class="link-icon"><relay-icon [name]="link.icon" /></span>
            <span class="set-text"><strong>{{ link.label }}</strong><small>{{ link.hint }}</small></span>
            <relay-icon name="external-link" class="link-go" />
          </a>
        } @else {
          <a class="link-tile" [class]="'link-tile ' + link.tone" routerLink="/settings" [queryParams]="{ section: link.section }">
            <span class="link-icon"><relay-icon [name]="link.icon" /></span>
            <span class="set-text"><strong>{{ link.label }}</strong><small>{{ link.hint }}</small></span>
            <relay-icon name="chevron-right" class="link-go" />
          </a>
        }
      }
    </div>

  `,
})
export class DataSection implements OnDestroy {
  private readonly api = inject(SettingsApi);
  private readonly admin$ = inject(SettingsAdminApi);
  private readonly session = inject(Session);
  private readonly tx = inject(Transactions);
  protected readonly feedback = new Feedback();
  protected readonly backups = signal<Backup[]>([]);
  protected readonly statements = signal<Statement[]>([]);
  /** CSV export: this year's movements unless the filters say otherwise. */
  protected readonly exportFilters = signal<TransactionFilters>({ ...emptyFilters(), period: 'year' });
  protected readonly exportFormat = signal<CsvFormat>('excel');
  protected readonly exportCount = signal<number | null>(null);
  /** Progress text while the export runs. */
  protected readonly exporting = signal<string | null>(null);
  protected readonly formats = CSV_FORMATS;
  private readonly exportQuery = computed(() => filtersToQuery(this.exportFilters(), this.tx.categories()), {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  protected readonly exportSummary = computed(() => {
    const count = this.exportCount();
    if (count === null) return 'Contando…';
    return count === 0 ? 'Ningún movimiento con estos filtros' : `Se exportarán ${count.toLocaleString('es-ES')} ${count === 1 ? 'movimiento' : 'movimientos'}`;
  });
  protected readonly loaded = signal(false);
  /** Set once every first request settled: the section shows its content at once. */
  protected readonly ready = this.loaded;
  protected readonly working = signal(false);
  protected readonly confirming = signal<string | null>(null);
  protected readonly admin = computed(() => !!this.session.user()?.admin);
  protected readonly classic = classicUrl;
  protected readonly dateTime = formatDateTime;
  protected readonly day = formatDay;
  protected readonly download = backupDownloadUrl;
  protected readonly links = [
    { label: 'Importaciones', hint: 'Extractos CSV, QIF, OFX y otras aplicaciones', icon: 'file-up', section: 'imports', path: '', tone: 'tone-blue', external: false },
    { label: 'Reglas', hint: 'Categoriza y etiqueta automáticamente lo importado', icon: 'workflow', section: 'rules', path: '', tone: 'tone-indigo', external: false },
    { label: 'Hoja de Google con informes', hint: 'Plantilla conectada a la API de Relay', icon: 'chart-column', section: '', path: '/reports/google_sheets_instructions', tone: 'tone-green', external: true },
  ];
  private poll: ReturnType<typeof setTimeout> | undefined;
  private countTimer: ReturnType<typeof setTimeout> | undefined;
  private countRequest = 0;

  constructor() {
    void this.load();
    void this.tx.loadReferences().catch(() => undefined);
    // How many movements the export would contain, shortly after the filters change.
    effect(() => {
      const query = this.exportQuery();
      untracked(() => {
        clearTimeout(this.countTimer);
        this.exportCount.set(null);
        const request = ++this.countRequest;
        this.countTimer = setTimeout(async () => {
          const page = await this.tx.list(query, 1, 1).catch(() => null);
          if (request === this.countRequest) this.exportCount.set(page?.totalCount ?? 0);
        }, 300);
      });
    });
  }

  ngOnDestroy(): void {
    clearTimeout(this.poll);
    clearTimeout(this.countTimer);
  }

  protected status(backup: Backup): { label: string; tone: string } {
    return STATUS[backup.status] ?? { label: backup.status, tone: 'var(--text-secondary)' };
  }

  protected async createBackup(): Promise<void> {
    await this.feedback.run('Copia en marcha; estará lista en unos segundos', async () => {
      await this.api.createBackup();
      await this.loadBackups();
    });
  }

  protected async removeBackup(backup: Backup): Promise<void> {
    if (!this.confirm(backup.id)) return;
    await this.feedback.run('Copia eliminada', async () => {
      await this.api.deleteBackup(backup.id);
      await this.loadBackups();
    });
  }

  protected async exportCsv(): Promise<void> {
    this.feedback.error.set(null);
    this.exporting.set('Preparando…');
    try {
      const rows = await fetchAllTransactions(this.tx, this.exportQuery(), (loaded, total) =>
        this.exporting.set(`Exportando ${loaded.toLocaleString('es-ES')} / ${total.toLocaleString('es-ES')}`),
      );
      saveFile(`relay-movimientos-${isoDate(new Date())}.csv`, transactionsCsv(rows, this.tx.categories(), this.exportFormat()));
      this.feedback.flash(`CSV descargado: ${rows.length.toLocaleString('es-ES')} movimientos`);
    } catch (err) {
      this.feedback.error.set(errorMessage(err));
    } finally {
      this.exporting.set(null);
    }
  }

  protected async removeStatement(statement: Statement): Promise<void> {
    if (!this.confirm(statement.id)) return;
    await this.feedback.run('Extracto eliminado', async () => {
      await this.admin$.deleteStatement(statement.id);
      this.statements.set(await this.admin$.statements());
    });
  }

  /** First click arms the delete, the second confirms it. */
  private confirm(id: string): boolean {
    if (this.confirming() !== id) {
      this.confirming.set(id);
      return false;
    }
    this.confirming.set(null);
    return true;
  }

  /** Reloads backups, and keeps polling while one is being generated. */
  private async loadBackups(): Promise<void> {
    clearTimeout(this.poll);
    const backups = await this.api.backups();
    this.backups.set(backups.sort((a, b) => b.created_at.localeCompare(a.created_at)));
    const pending = backups.some((backup) => backup.status === 'pending' || backup.status === 'processing');
    this.working.set(pending);
    if (pending) this.poll = setTimeout(() => void this.loadBackups().catch(() => undefined), 2000);
  }

  private async load(): Promise<void> {
    const tasks: Promise<unknown>[] = [this.admin$.statements().then((items) => this.statements.set(items))];
    if (this.admin()) tasks.push(this.loadBackups());
    const results = await Promise.allSettled(tasks);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) this.feedback.error.set(errorMessage((failed as PromiseRejectedResult).reason));
    this.loaded.set(true);
  }
}
