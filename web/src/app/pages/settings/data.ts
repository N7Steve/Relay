import { Component, type OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { classicUrl } from '../../core/classic';
import { isoDate } from '../../core/format';
import { Session } from '../../core/session';
import { type Backup, SettingsApi, backupDownloadUrl } from '../../core/settings';
import { Icon } from '../../shared/icon';
import {
  type DriveConnection,
  type DriveDateRange,
  type DriveFrequency,
  type DriveSchedule,
  type ManagedAccount,
  SettingsAdminApi,
  type Statement,
  downloadText,
} from './admin-api';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES, formatDateTime, formatDay } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'En cola', tone: 'var(--text-secondary)' },
  processing: { label: 'Generando…', tone: 'var(--color-warning)' },
  completed: { label: 'Lista', tone: 'var(--color-success)' },
  failed: { label: 'Error', tone: 'var(--color-destructive)' },
};

const FREQUENCIES: { value: DriveFrequency; label: string }[] = [
  { value: 'daily', label: 'Cada día' },
  { value: 'weekly', label: 'Cada semana' },
  { value: 'monthly', label: 'Cada mes' },
];

const RANGES: { value: DriveDateRange; label: string }[] = [
  { value: 'all_history', label: 'Todo el historial' },
  { value: 'current_year', label: 'Año en curso' },
  { value: 'rolling_days', label: 'Últimos N días' },
  { value: 'fixed_start', label: 'Desde una fecha' },
];

const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

interface ScheduleForm {
  id: string | null;
  name: string;
  filename: string;
  frequency: DriveFrequency;
  run_at: string;
  weekday: number;
  day_of_month: number;
  date_range: DriveDateRange;
  rolling_days: number;
  fixed_start_date: string;
  account_ids: Set<string>;
  export_format: 'clean' | 'detailed' | 'snapshot';
  include_category: boolean;
  include_tags: boolean;
}

/** Data: backups, CSV export, Google Drive exports, statements vault and import links (classic Exportaciones). */
@Component({
  selector: 'relay-settings-data',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, RouterLink, ConfirmDialog, SettingsHead, CardHead, Callout, SettingsSkeleton],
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
      .mini-label { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em;
        text-transform: uppercase; color: var(--text-subdued); }
      .list-label { display: flex; justify-content: space-between; align-items: center; }
      .accounts { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 6px; max-height: 220px; overflow-y: auto;
        padding: 8px; border-radius: 12px; background-color: var(--color-surface-inset); }
      .check { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px; font-size: 13px; cursor: pointer; }
      .check:hover { background-color: var(--color-surface-hover); }
      .check--on { background-color: var(--color-container); box-shadow: var(--shadow-border-xs); font-weight: var(--font-weight-medium); }
      .check span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .editor { display: flex; flex-direction: column; gap: 12px; padding: 14px; border-radius: 12px;
        background-color: color-mix(in oklab, var(--color-violet-500) 5%, var(--color-surface-inset));
        box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--color-violet-500) 20%, transparent); }
      .editor .accounts { background-color: var(--color-container); }
      .toggles { display: flex; gap: 16px; flex-wrap: wrap; font-size: 13px; }
      .tag-soft relay-icon { font-size: 11px; }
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
      <relay-card-head icon="download" tone="blue" title="Movimientos a CSV" subtitle="En su moneda original; los importes positivos son salidas." [divided]="true" />
      <div class="fields">
        <label class="form-field">
          <span class="form-field__label">Desde</span>
          <input class="form-field__input" type="date" name="export_start" [(ngModel)]="exportStart" />
        </label>
        <label class="form-field">
          <span class="form-field__label">Hasta</span>
          <input class="form-field__input" type="date" name="export_end" [(ngModel)]="exportEnd" />
        </label>
      </div>
      <div class="list-label">
        <span class="mini-label"><relay-icon name="wallet" />Cuentas · {{ exportAccounts().size || 'todas' }}</span>
        <button type="button" class="link-button small" (click)="clearExportAccounts()">Todas</button>
      </div>
      <div class="accounts">
        @for (account of accounts(); track account.id) {
          <label class="check" [class.check--on]="exportAccounts().has(account.id)">
            <input type="checkbox" [checked]="exportAccounts().has(account.id)" (change)="toggleExportAccount(account.id)" />
            <span>{{ account.name }}</span>
          </label>
        }
      </div>
      <div class="actions">
        <button type="button" class="button button--primary" [disabled]="feedback.busy() || !exportStart || !exportEnd" (click)="exportCsv()">
          <relay-icon name="download" />Descargar CSV
        </button>
      </div>
    </section>

    <section class="card">
      <relay-card-head icon="upload" tone="violet" title="Exportaciones a Google Drive" [divided]="true"
        [subtitle]="drive()?.connected ? 'Conectado como ' + (drive()?.connection?.email || 'tu cuenta de Google') + '.' : 'Conecta tu cuenta de Google para enviar hojas de cálculo periódicas.'">
        @if (drive()?.connected) {
          <span class="tag-soft tone-green"><relay-icon name="circle-check" />Conectado</span>
          <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || !!editing()" (click)="newSchedule()">
            <relay-icon name="plus" />Nueva
          </button>
          <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="disconnectingDrive.set(true)">Desconectar</button>
        } @else {
          <a class="button button--outline button--small" [href]="classic('/family_exports')"><relay-icon name="external-link" />Conectar Google Drive</a>
        }
      </relay-card-head>
      @if (drive() && !drive()!.external_access) {
        <relay-callout kind="info" icon="globe">Google Drive está desactivado en este servidor (Conexiones y sistema → Servicios externos).</relay-callout>
      }

      @if (editing(); as form) {
        <form class="editor" (ngSubmit)="saveSchedule(form)">
          <span class="mini-label"><relay-icon name="calendar-clock" />{{ form.id ? 'Editar exportación' : 'Nueva exportación' }}</span>
          <div class="fields">
            <label class="form-field">
              <span class="form-field__label">Nombre</span>
              <input class="form-field__input" name="sched_name" required [(ngModel)]="form.name" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Archivo en Drive</span>
              <input class="form-field__input" name="sched_file" required [(ngModel)]="form.filename" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Frecuencia</span>
              <select class="form-field__input" name="sched_freq" [(ngModel)]="form.frequency">
                @for (option of frequencies; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            </label>
            <label class="form-field">
              <span class="form-field__label">Hora</span>
              <input class="form-field__input" type="time" name="sched_time" [(ngModel)]="form.run_at" />
            </label>
            @if (form.frequency === 'weekly') {
              <label class="form-field">
                <span class="form-field__label">Día de la semana</span>
                <select class="form-field__input" name="sched_weekday" [(ngModel)]="form.weekday">
                  @for (name of weekdays; track $index) {
                    <option [ngValue]="$index">{{ name }}</option>
                  }
                </select>
              </label>
            }
            @if (form.frequency === 'monthly') {
              <label class="form-field">
                <span class="form-field__label">Día del mes</span>
                <input class="form-field__input" type="number" min="1" max="31" name="sched_dom" [(ngModel)]="form.day_of_month" />
              </label>
            }
            <label class="form-field">
              <span class="form-field__label">Periodo</span>
              <select class="form-field__input" name="sched_range" [(ngModel)]="form.date_range">
                @for (option of ranges; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            </label>
            @if (form.date_range === 'rolling_days') {
              <label class="form-field">
                <span class="form-field__label">Días</span>
                <input class="form-field__input" type="number" min="1" max="3650" name="sched_days" [(ngModel)]="form.rolling_days" />
              </label>
            }
            @if (form.date_range === 'fixed_start') {
              <label class="form-field">
                <span class="form-field__label">Desde</span>
                <input class="form-field__input" type="date" name="sched_start" [(ngModel)]="form.fixed_start_date" />
              </label>
            }
            <label class="form-field">
              <span class="form-field__label">Formato</span>
              <select class="form-field__input" name="sched_format" [(ngModel)]="form.export_format">
                <option value="detailed">Detallado</option>
                <option value="clean">Limpio</option>
                <option value="snapshot">Instantánea de saldos</option>
              </select>
            </label>
          </div>
          <div class="toggles">
            <label class="check"><input type="checkbox" name="sched_cat" [(ngModel)]="form.include_category" />Incluir categoría</label>
            <label class="check"><input type="checkbox" name="sched_tags" [(ngModel)]="form.include_tags" />Incluir etiquetas</label>
          </div>
          <span class="mini-label"><relay-icon name="wallet" />Cuentas · {{ form.account_ids.size }}</span>
          <div class="accounts">
            @for (account of accounts(); track account.id) {
              <label class="check" [class.check--on]="form.account_ids.has(account.id)">
                <input type="checkbox" [checked]="form.account_ids.has(account.id)" (change)="toggleAccount(form, account.id)" />
                <span>{{ account.name }}</span>
              </label>
            }
          </div>
          <div class="actions">
            <button type="button" class="button button--secondary" (click)="editing.set(null)">Cancelar</button>
            <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !form.account_ids.size || !form.name.trim() || !form.filename.trim()">
              <relay-icon name="check" />Guardar
            </button>
          </div>
        </form>
      }

      @if (drive()?.connected) {
        <div class="set-list">
          @for (schedule of schedules(); track schedule.id) {
            <div class="set-row" [style.--tone]="scheduleTone(schedule)">
              <span class="set-icon"><relay-icon name="calendar-clock" /></span>
              <span class="set-text">
                <strong>{{ schedule.name }} <span class="tag-soft">{{ scheduleLabel(schedule) }}</span></strong>
                <small>{{ frequencyLabel(schedule) }} · {{ schedule.filename }}
                  @if (schedule.next_run_at) { · próxima {{ dateTime(schedule.next_run_at) }} }</small>
              </span>
              <span class="set-control">
                <button type="button" class="icon-button" title="Ejecutar ahora" aria-label="Ejecutar ahora" [disabled]="feedback.busy()" (click)="runSchedule(schedule)"><relay-icon name="play" /></button>
                <button type="button" class="icon-button" [attr.aria-label]="schedule.status === 'paused' ? 'Reanudar' : 'Pausar'" [disabled]="feedback.busy()"
                  (click)="pauseSchedule(schedule)"><relay-icon [name]="schedule.status === 'paused' ? 'play' : 'pause'" /></button>
                <button type="button" class="icon-button" aria-label="Editar" [disabled]="feedback.busy()" (click)="editSchedule(schedule)"><relay-icon name="pencil-line" /></button>
                <button type="button" class="icon-button" [attr.aria-label]="confirming() === schedule.id ? 'Confirmar borrado' : 'Eliminar'" [disabled]="feedback.busy()"
                  (click)="removeSchedule(schedule)"><relay-icon [name]="confirming() === schedule.id ? 'check' : 'trash-2'" /></button>
              </span>
            </div>
          } @empty {
            @if (!editing()) {
              <p class="empty" style="padding: 14px 16px">No hay exportaciones programadas.</p>
            }
          }
        </div>
      }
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

    @if (disconnectingDrive()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Desconectar Google Drive?" action="Desconectar" [busy]="feedback.busy()"
        body="Las exportaciones programadas dejarán de ejecutarse hasta que vuelvas a conectar Drive."
        (confirmed)="disconnectDrive()" (cancelled)="disconnectingDrive.set(false)" />
    }
  `,
})
export class DataSection implements OnDestroy {
  private readonly api = inject(SettingsApi);
  private readonly admin$ = inject(SettingsAdminApi);
  private readonly session = inject(Session);
  protected readonly feedback = new Feedback();
  protected readonly backups = signal<Backup[]>([]);
  protected readonly accounts = signal<ManagedAccount[]>([]);
  protected readonly statements = signal<Statement[]>([]);
  protected readonly drive = signal<DriveConnection | null>(null);
  protected readonly schedules = signal<DriveSchedule[]>([]);
  protected readonly editing = signal<ScheduleForm | null>(null);
  protected readonly disconnectingDrive = signal(false);
  protected readonly exportAccounts = signal(new Set<string>());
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
  protected readonly frequencies = FREQUENCIES;
  protected readonly ranges = RANGES;
  protected readonly weekdays = WEEKDAYS;
  protected exportStart = isoDate(new Date(new Date().getFullYear(), 0, 1));
  protected exportEnd = isoDate(new Date());
  protected readonly links = [
    { label: 'Importaciones', hint: 'Extractos CSV, QIF, OFX y otras aplicaciones', icon: 'file-up', section: 'imports', path: '', tone: 'tone-blue', external: false },
    { label: 'Reglas', hint: 'Categoriza y etiqueta automáticamente lo importado', icon: 'workflow', section: 'rules', path: '', tone: 'tone-indigo', external: false },
    { label: 'Hoja de Google con informes', hint: 'Plantilla conectada a la API de Relay', icon: 'chart-column', section: '', path: '/reports/google_sheets_instructions', tone: 'tone-green', external: true },
  ];
  private poll: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    void this.load();
  }

  ngOnDestroy(): void {
    clearTimeout(this.poll);
  }

  protected status(backup: Backup): { label: string; tone: string } {
    return STATUS[backup.status] ?? { label: backup.status, tone: 'var(--text-secondary)' };
  }

  protected clearExportAccounts(): void {
    this.exportAccounts.set(new Set());
  }

  protected toggleExportAccount(id: string): void {
    this.exportAccounts.update((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected toggleAccount(form: ScheduleForm, id: string): void {
    const next = new Set(form.account_ids);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.editing.set({ ...form, account_ids: next });
  }

  protected frequencyLabel(schedule: DriveSchedule): string {
    const time = schedule.run_at?.slice(0, 5) ?? '';
    if (schedule.frequency === 'weekly') return `Cada ${WEEKDAYS[schedule.weekday ?? 1]?.toLowerCase()} a las ${time}`;
    if (schedule.frequency === 'monthly') return `El día ${schedule.day_of_month ?? 1} de cada mes a las ${time}`;
    return `Cada día a las ${time}`;
  }

  protected scheduleLabel(schedule: DriveSchedule): string {
    if (schedule.status === 'paused') return 'En pausa';
    if (schedule.status === 'needs_attention' || schedule.last_error_code) return 'Revisar';
    return 'Activa';
  }

  protected scheduleTone(schedule: DriveSchedule): string {
    if (schedule.status === 'paused') return 'var(--text-secondary)';
    if (schedule.status === 'needs_attention' || schedule.last_error_code) return 'var(--color-warning)';
    return 'var(--color-success)';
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
    await this.feedback.run('CSV descargado', async () => {
      const ids = [...this.exportAccounts()];
      const csv = await this.admin$.exportTransactionsCsv({
        start_date: this.exportStart,
        end_date: this.exportEnd,
        ...(ids.length ? { account_ids: ids } : {}),
      });
      downloadText(`relay-movimientos-${this.exportStart}-${this.exportEnd}.csv`, csv);
    });
  }

  protected newSchedule(): void {
    this.editing.set({
      id: null,
      name: 'Movimientos de Relay',
      filename: 'relay-movimientos',
      frequency: 'weekly',
      run_at: '07:00',
      weekday: 1,
      day_of_month: 1,
      date_range: 'current_year',
      rolling_days: 90,
      fixed_start_date: isoDate(new Date(new Date().getFullYear(), 0, 1)),
      account_ids: new Set(this.accounts().map((account) => account.id)),
      export_format: 'detailed',
      include_category: true,
      include_tags: true,
    });
  }

  protected editSchedule(schedule: DriveSchedule): void {
    this.editing.set({
      id: schedule.id,
      name: schedule.name,
      filename: schedule.filename,
      frequency: schedule.frequency,
      run_at: schedule.run_at?.slice(0, 5) ?? '07:00',
      weekday: schedule.weekday ?? 1,
      day_of_month: schedule.day_of_month ?? 1,
      date_range: schedule.date_range,
      rolling_days: schedule.rolling_days ?? 90,
      fixed_start_date: schedule.fixed_start_date ?? '',
      account_ids: new Set(schedule.filters?.account_ids ?? []),
      export_format: schedule.filters?.export_format ?? 'detailed',
      include_category: schedule.filters?.include_category ?? true,
      include_tags: schedule.filters?.include_tags ?? true,
    });
  }

  protected async saveSchedule(form: ScheduleForm): Promise<void> {
    const attrs = {
      name: form.name.trim(),
      filename: form.filename.trim(),
      frequency: form.frequency,
      run_at: form.run_at,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      date_range: form.date_range,
      weekday: form.frequency === 'weekly' ? Number(form.weekday) : null,
      day_of_month: form.frequency === 'monthly' ? Number(form.day_of_month) : null,
      rolling_days: form.date_range === 'rolling_days' ? Number(form.rolling_days) : null,
      fixed_start_date: form.date_range === 'fixed_start' ? form.fixed_start_date : null,
      filters: {
        account_ids: [...form.account_ids],
        export_format: form.export_format,
        include_category: form.include_category,
        include_tags: form.include_tags,
      },
    };
    // Optional attributes left empty are not sent (the API schema rejects nulls).
    const clean = Object.fromEntries(Object.entries(attrs).filter(([, value]) => value !== null)) as unknown as DriveSchedule;
    const ok = await this.feedback.run(form.id ? 'Exportación actualizada' : 'Exportación creada', async () => {
      if (form.id) await this.admin$.updateDriveSchedule(form.id, clean);
      else await this.admin$.createDriveSchedule(clean);
      this.schedules.set(await this.admin$.driveSchedules());
    });
    if (ok) this.editing.set(null);
  }

  protected async runSchedule(schedule: DriveSchedule): Promise<void> {
    await this.feedback.run('Exportación en marcha', async () => {
      await this.admin$.runDriveExport(schedule.id);
    });
  }

  protected async pauseSchedule(schedule: DriveSchedule): Promise<void> {
    const status = schedule.status === 'paused' ? 'active' : 'paused';
    await this.feedback.run(status === 'paused' ? 'Exportación en pausa' : 'Exportación reanudada', async () => {
      await this.admin$.updateDriveSchedule(schedule.id, { status });
      this.schedules.set(await this.admin$.driveSchedules());
    });
  }

  protected async removeSchedule(schedule: DriveSchedule): Promise<void> {
    if (!this.confirm(schedule.id)) return;
    await this.feedback.run('Exportación eliminada', async () => {
      await this.admin$.deleteDriveSchedule(schedule.id);
      this.schedules.set(await this.admin$.driveSchedules());
    });
  }

  protected async disconnectDrive(): Promise<void> {
    await this.feedback.run('Google Drive desconectado', async () => {
      await this.admin$.disconnectDrive();
      this.drive.set(await this.admin$.driveConnection());
      this.schedules.set([]);
    });
    this.disconnectingDrive.set(false);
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
    const tasks: Promise<unknown>[] = [
      this.admin$.accounts().then((accounts) => this.accounts.set(accounts.filter((account) => account.status === 'active' && !account.archived))),
      this.admin$.statements().then((items) => this.statements.set(items)),
      this.admin$.driveConnection().then(async (drive) => {
        this.drive.set(drive);
        if (drive.connected) this.schedules.set(await this.admin$.driveSchedules());
      }),
    ];
    if (this.admin()) tasks.push(this.loadBackups());
    const results = await Promise.allSettled(tasks);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) this.feedback.error.set(errorMessage((failed as PromiseRejectedResult).reason));
    this.loaded.set(true);
  }
}
