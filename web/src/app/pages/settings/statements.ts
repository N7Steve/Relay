import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { API_BASE, Api } from '../../core/api';
import { formatMoney, minorUnits } from '../../core/format';
import { Icon } from '../../shared/icon';
import { type ManagedAccount, SettingsAdminApi } from './admin-api';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES, formatDay } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

export interface VaultStatement {
  id: string;
  filename: string;
  content_type: string;
  byte_size: number;
  account_id: string | null;
  review_status: 'unmatched' | 'linked' | 'rejected' | string;
  institution_name_hint: string | null;
  account_name_hint: string | null;
  account_last4_hint: string | null;
  period_start_on: string | null;
  period_end_on: string | null;
  opening_balance: string | null;
  closing_balance: string | null;
  currency: string | null;
  match_confidence: string | null;
  created_at: string;
}

export interface ReconciliationCheck {
  key: 'opening_balance' | 'closing_balance' | 'period_movement';
  statement_amount: string;
  ledger_amount: string;
  difference: string;
  status: 'matched' | 'mismatched';
}

export interface StatementDetail extends VaultStatement {
  manageable: boolean;
  suggested_account: { id: string; name: string } | null;
  reconciliation_checks: ReconciliationCheck[];
}

const EMPTY_FORM = {
  institution_name_hint: '',
  account_name_hint: '',
  account_last4_hint: '',
  currency: '',
  period_start_on: '',
  period_end_on: '',
  opening_balance: '',
  closing_balance: '',
};

type StatementForm = typeof EMPTY_FORM;

const CHECK_LABELS: Record<string, string> = {
  opening_balance: 'Saldo inicial',
  closing_balance: 'Saldo final',
  period_movement: 'Movimiento del periodo',
};

/** "1,2 MB" for a byte count. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toLocaleString('es-ES', { maximumFractionDigits: 1 })} ${units[unit]}`;
}

/** A decimal string from the API in the statement's currency. */
export function decimalMoney(value: string | null | undefined, currency: string): string {
  if (value === null || value === undefined || value === '') return '—';
  return formatMoney(Math.round(Number(value) * minorUnits(currency)), currency);
}

/** Statements vault (classic /account_statements): upload, link to accounts, balance checks. */
@Component({
  selector: 'relay-settings-statements',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [FormsModule, Icon, ConfirmDialog, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      .upload { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
      .upload .form-field { flex: 1 1 220px; }
      .detail { display: flex; flex-direction: column; gap: 12px; margin: 0 16px 14px 62px; padding: 14px; border-radius: 12px;
        background-color: var(--color-surface-inset); }
      @media (max-width: 640px) { .detail { margin-left: 16px; } }
      .checks { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
      .checks th, .checks td { padding: 6px 8px; border-top: 1px solid var(--border-primary); text-align: right; }
      .checks th:first-child, .checks td:first-child { text-align: left; }
      .checks th { font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-subdued); }
      .mini { font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-subdued); }
    `,
  ],
  template: `
    <relay-settings-head icon="archive" tone="orange" title="Bóveda de extractos" subtitle="Extractos bancarios en PDF, CSV o Excel archivados para conciliar los saldos de tus cuentas." />
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="card:2 label card:3 label card:3" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    <section class="card">
      <relay-card-head icon="upload" tone="orange" title="Subir extractos" [subtitle]="'Espacio usado: ' + storage()" />
      <form class="upload" (ngSubmit)="upload(fileInput)">
        <label class="form-field">
          <span class="form-field__label">Archivos</span>
          <input #fileInput class="form-field__input" type="file" name="files" multiple accept=".pdf,.csv,.xlsx" (change)="picked.set(fileInput.files?.length ?? 0)" />
        </label>
        <label class="form-field">
          <span class="form-field__label">Cuenta</span>
          <select class="form-field__input" name="target" [(ngModel)]="uploadAccount">
            <option value="">Sin vincular (sugerir)</option>
            @for (account of accounts(); track account.id) {
              <option [value]="account.id">{{ account.name }}</option>
            }
          </select>
        </label>
        <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !picked()"><relay-icon name="upload" />Subir</button>
      </form>
    </section>

    @for (group of groups(); track group.key) {
      <p class="group-label">{{ group.label }}</p>
      <section class="card">
        <div class="set-list">
          @for (statement of group.items; track statement.id) {
            <div class="set-row" [class.tone-orange]="!statement.account_id" [class.tone-green]="statement.account_id">
              <span class="set-icon"><relay-icon [name]="statement.account_id ? 'link-2' : 'receipt'" /></span>
              <span class="set-text">
                <strong>{{ statement.filename }}</strong>
                <small>{{ statement.account_id ? accountName(statement.account_id) : (statement.institution_name_hint || statement.account_name_hint || 'Sin cuenta') }}
                  · {{ period(statement) }} · {{ bytes(statement.byte_size) }}</small>
              </span>
              <span class="set-control">
                <a class="icon-button" [href]="downloadUrl(statement.id)" [attr.aria-label]="'Descargar ' + statement.filename"><relay-icon name="download" /></a>
                <button type="button" class="button button--outline button--small" [attr.aria-expanded]="open()?.id === statement.id" (click)="toggle(statement)">
                  {{ open()?.id === statement.id ? 'Cerrar' : 'Abrir' }}</button>
              </span>
            </div>
            @if (open(); as detail) {
              @if (detail.id === statement.id) {
                <div class="detail motion-expand" animate.leave="motion-collapse">
                  <span class="mini">Cuenta</span>
                  @if (detail.account_id) {
                    <div class="inline-form" style="align-items: center">
                      <span class="tag-soft tone-green"><relay-icon name="link-2" />Vinculado a {{ accountName(detail.account_id) }}</span>
                      @if (detail.manageable) {
                        <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="act('unlink_statement', 'Extracto desvinculado')">Desvincular</button>
                      }
                    </div>
                  } @else if (detail.manageable) {
                    <div class="inline-form">
                      <select class="select inline-select" aria-label="Cuenta del extracto" [(ngModel)]="linkAccount" name="link">
                        <option value="">Elige una cuenta…</option>
                        @for (account of accounts(); track account.id) {
                          <option [value]="account.id">{{ account.name }}{{ detail.suggested_account?.id === account.id ? ' (sugerida)' : '' }}</option>
                        }
                      </select>
                      <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || !linkAccount" (click)="link()">Vincular</button>
                      @if (detail.review_status !== 'rejected') {
                        <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="act('reject_statement', 'Se deja sin vincular')">Dejar sin vincular</button>
                      }
                    </div>
                    @if (detail.suggested_account; as suggestion) {
                      <small class="set-text"><span>Sugerencia: {{ suggestion.name }}@if (detail.match_confidence) { ({{ confidence(detail.match_confidence) }}) }</span></small>
                    }
                  }

                  <span class="mini">Conciliación</span>
                  @if (detail.reconciliation_checks.length) {
                    <table class="checks">
                      <thead><tr><th>Comprobación</th><th>Extracto</th><th>Relay</th><th>Diferencia</th></tr></thead>
                      <tbody>
                        @for (check of detail.reconciliation_checks; track check.key) {
                          <tr>
                            <td><span class="tag-soft" [class.tone-green]="check.status === 'matched'" [class.tone-red]="check.status !== 'matched'">
                              <relay-icon [name]="check.status === 'matched' ? 'circle-check' : 'circle-alert'" />{{ checkLabel(check.key) }}</span></td>
                            <td>{{ money(check.statement_amount, detail) }}</td>
                            <td>{{ money(check.ledger_amount, detail) }}</td>
                            <td>{{ money(check.difference, detail) }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  } @else {
                    <small class="set-text"><span>Vincula el extracto e indica el periodo y los saldos para compararlos con Relay.</span></small>
                  }

                  @if (detail.manageable) {
                    <span class="mini">Datos del extracto</span>
                    <form class="fields" (ngSubmit)="save()">
                      <label class="form-field"><span class="form-field__label">Entidad</span>
                        <input class="form-field__input" name="institution" maxlength="200" [(ngModel)]="form.institution_name_hint" /></label>
                      <label class="form-field"><span class="form-field__label">Nombre de la cuenta</span>
                        <input class="form-field__input" name="account_hint" maxlength="200" [(ngModel)]="form.account_name_hint" /></label>
                      <label class="form-field"><span class="form-field__label">Últimos 4 dígitos</span>
                        <input class="form-field__input" name="last4" maxlength="4" [(ngModel)]="form.account_last4_hint" /></label>
                      <label class="form-field"><span class="form-field__label">Moneda</span>
                        <input class="form-field__input" name="currency" maxlength="3" [(ngModel)]="form.currency" /></label>
                      <label class="form-field"><span class="form-field__label">Desde</span>
                        <input class="form-field__input" type="date" name="start" [(ngModel)]="form.period_start_on" /></label>
                      <label class="form-field"><span class="form-field__label">Hasta</span>
                        <input class="form-field__input" type="date" name="end" [(ngModel)]="form.period_end_on" /></label>
                      <label class="form-field"><span class="form-field__label">Saldo inicial</span>
                        <input class="form-field__input" inputmode="decimal" name="opening" [(ngModel)]="form.opening_balance" /></label>
                      <label class="form-field"><span class="form-field__label">Saldo final</span>
                        <input class="form-field__input" inputmode="decimal" name="closing" [(ngModel)]="form.closing_balance" /></label>
                      <div class="actions wide">
                        <button type="button" class="button button--outline-danger" [disabled]="feedback.busy()" (click)="deleting.set(detail)"><relay-icon name="trash-2" />Eliminar</button>
                        <button type="submit" class="button button--primary" [disabled]="feedback.busy()"><relay-icon name="check" />Guardar</button>
                      </div>
                    </form>
                  }
                </div>
              }
            }
          } @empty {
            <p class="empty" style="padding: 14px 16px">{{ group.empty }}</p>
          }
        </div>
      </section>
    }

    @if (deleting(); as statement) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar el extracto?" action="Eliminar" [busy]="feedback.busy()"
        [body]="'Se borrará «' + statement.filename + '» de la bóveda. Los movimientos de la cuenta no cambian.'"
        (confirmed)="remove(statement)" (cancelled)="deleting.set(null)" />
    }
  `,
})
export class StatementsSection {
  private readonly api = inject(Api);
  private readonly admin = inject(SettingsAdminApi);
  protected readonly feedback = new Feedback();
  protected readonly statements = signal<VaultStatement[]>([]);
  protected readonly accounts = signal<ManagedAccount[]>([]);
  protected readonly open = signal<StatementDetail | null>(null);
  protected readonly deleting = signal<VaultStatement | null>(null);
  protected readonly picked = signal(0);
  protected readonly bytes = formatBytes;
  protected readonly storage = computed(() => formatBytes(this.statements().reduce((sum, item) => sum + (item.byte_size || 0), 0)));
  protected readonly groups = computed(() => {
    const all = this.statements();
    return [
      { key: 'unmatched', label: 'Sin vincular', empty: 'No hay extractos pendientes de vincular.', items: all.filter((item) => !item.account_id && item.review_status === 'unmatched') },
      { key: 'linked', label: 'Vinculados', empty: 'Todavía no hay extractos vinculados a cuentas.', items: all.filter((item) => item.account_id) },
      { key: 'rejected', label: 'Sin cuenta', empty: 'Ningún extracto se ha dejado sin cuenta.', items: all.filter((item) => !item.account_id && item.review_status !== 'unmatched') },
    ].filter((group) => group.key !== 'rejected' || group.items.length);
  });
  protected uploadAccount = '';
  protected linkAccount = '';
  protected form: StatementForm = { ...EMPTY_FORM };

  constructor() {
    void this.feedback.load(async () => {
      const [statements, accounts] = await Promise.all([this.list(), this.admin.accounts()]);
      this.statements.set(statements);
      this.accounts.set(accounts.filter((account) => account.capabilities.write));
    });
  }

  protected accountName(id: string): string {
    return this.accounts().find((account) => account.id === id)?.name ?? 'una cuenta';
  }

  protected period(statement: VaultStatement): string {
    if (!statement.period_start_on && !statement.period_end_on) return `subido el ${formatDay(statement.created_at)}`;
    return `${formatDay(statement.period_start_on)} – ${formatDay(statement.period_end_on)}`;
  }

  protected checkLabel(key: string): string {
    return CHECK_LABELS[key] ?? key;
  }

  protected confidence(value: string): string {
    return `${Math.round(Number(value) * 100)} %`;
  }

  protected money(value: string, statement: StatementDetail): string {
    const account = this.accounts().find((item) => item.id === statement.account_id);
    return decimalMoney(value, statement.currency || account?.currency || 'EUR');
  }

  protected downloadUrl(id: string): string {
    return `${API_BASE}/files/download?kind=statement&id=${encodeURIComponent(id)}`;
  }

  protected async toggle(statement: VaultStatement): Promise<void> {
    if (this.open()?.id === statement.id) {
      this.open.set(null);
      return;
    }
    await this.feedback.run(null, () => this.show(statement.id));
  }

  protected async upload(input: HTMLInputElement): Promise<void> {
    const files = Array.from(input.files ?? []);
    let duplicates = 0;
    const ok = await this.feedback.run(null, async () => {
      for (const file of files) {
        const token = await this.admin.upload(file);
        const result = await this.api.write<{ duplicate?: boolean }>('upload_statement', {
          upload_token: token,
          ...(this.uploadAccount ? { account_id: this.uploadAccount } : {}),
        });
        if (result.duplicate) duplicates++;
      }
      this.statements.set(await this.list());
    });
    if (!ok) return;
    input.value = '';
    this.picked.set(0);
    const added = files.length - duplicates;
    this.feedback.flash(duplicates ? `${added} subidos; ${duplicates} ya estaban en la bóveda` : `${added} ${added === 1 ? 'extracto subido' : 'extractos subidos'}`);
  }

  protected async link(): Promise<void> {
    await this.act('link_statement', 'Extracto vinculado', { account_id: this.linkAccount });
  }

  protected async act(operation: string, message: string, args: Record<string, unknown> = {}): Promise<void> {
    const current = this.open();
    if (!current) return;
    await this.feedback.run(message, async () => {
      await this.api.write(operation, { statement_id: current.id, ...args });
      await this.refresh(current.id);
    });
  }

  protected async save(): Promise<void> {
    const current = this.open();
    if (!current) return;
    const changes = Object.fromEntries(Object.entries(this.form).map(([key, value]) => [key, value?.toString().trim() || null]));
    await this.feedback.run('Extracto guardado', async () => {
      await this.api.write('update_statement', { statement_id: current.id, ...changes });
      await this.refresh(current.id);
    });
  }

  protected async remove(statement: VaultStatement): Promise<void> {
    const ok = await this.feedback.run('Extracto eliminado', async () => {
      await this.api.write('delete_statement', { statement_id: statement.id });
      this.statements.set(await this.list());
      if (this.open()?.id === statement.id) this.open.set(null);
    });
    if (ok) this.deleting.set(null);
  }

  private async refresh(id: string): Promise<void> {
    const [statements] = await Promise.all([this.list(), this.show(id)]);
    this.statements.set(statements);
  }

  private async show(id: string): Promise<void> {
    const detail = await this.api.action<StatementDetail>('get_statement', { statement_id: id });
    this.linkAccount = detail.suggested_account?.id ?? '';
    this.form = {
      institution_name_hint: detail.institution_name_hint ?? '',
      account_name_hint: detail.account_name_hint ?? '',
      account_last4_hint: detail.account_last4_hint ?? '',
      currency: detail.currency ?? '',
      period_start_on: detail.period_start_on ?? '',
      period_end_on: detail.period_end_on ?? '',
      opening_balance: detail.opening_balance ?? '',
      closing_balance: detail.closing_balance ?? '',
    };
    this.open.set(detail);
  }

  private async list(): Promise<VaultStatement[]> {
    const items: VaultStatement[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.action<{ data: VaultStatement[]; pagination: { next_page: number | null } }>('list_statements', { page, per_page: 100 });
      items.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return items;
  }
}

