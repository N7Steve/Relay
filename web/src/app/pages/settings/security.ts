import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  type ApiKey,
  type CreatedApiKey,
  type OauthGrant,
  type PendingChange,
  type PendingChangeGroup,
  type SecurityOverview,
  SettingsApi,
  type UserSession,
} from '../../core/settings';
import { errorMessage } from '../../core/api';
import { formatMoney, minorUnits } from '../../core/format';
import { Icon } from '../../shared/icon';
import { AccessSection } from './access';
import { Feedback, SECTION_STYLES, formatDateTime, formatDay } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

/** Labels of the classic pending-changes summary (settings.pending_changes.types). */
const CHANGE_TYPES: Record<string, [string, string]> = {
  expenses: ['gasto', 'gastos'],
  income: ['ingreso', 'ingresos'],
  transfers: ['transferencia', 'transferencias'],
  transactions: ['movimiento', 'movimientos'],
  categories: ['categoría', 'categorías'],
  merchants: ['comercio', 'comercios'],
  tags: ['etiqueta', 'etiquetas'],
  rules: ['regla', 'reglas'],
  trades: ['operación de inversión', 'operaciones de inversión'],
  holdings: ['posición', 'posiciones'],
  valuations: ['valoración', 'valoraciones'],
  accounts: ['cuenta', 'cuentas'],
  budgets: ['cambio de presupuesto', 'cambios de presupuesto'],
  goals: ['cambio de objetivo', 'cambios de objetivos'],
  agenda: ['cambio de agenda', 'cambios de agenda'],
  files: ['importación o documento', 'importaciones o documentos'],
  integrations: ['conexión o sincronización', 'conexiones o sincronizaciones'],
  settings: ['cambio de perfil o ajustes', 'cambios de perfil o ajustes'],
  organization: ['cambio de organización', 'cambios de organización'],
  movements: ['cambio financiero', 'cambios financieros'],
};

const CHANGE_ACTIONS: Record<string, string> = {
  create: 'Añadir',
  update: 'Modificar',
  delete: 'Eliminar',
  prepare: 'Preparar',
};

const CHANGE_STATUSES: Record<PendingChange['status'], { label: string; tone: string }> = {
  pending: { label: 'Pendiente de aprobación', tone: 'var(--color-warning)' },
  approved: { label: 'Aprobada, en cola', tone: 'var(--color-gray-400)' },
  applying: { label: 'Aplicando', tone: 'var(--color-warning)' },
  applied: { label: 'Aplicada', tone: 'var(--color-success)' },
  failed: { label: 'Detenida por un error', tone: 'var(--color-destructive)' },
  rejected: { label: 'Descartada', tone: 'var(--color-gray-400)' },
};

/** "3 gastos" in the classic wording. */
export function changeTypeLabel(type: string, count: number): string {
  const [one, other] = CHANGE_TYPES[type] ?? ['cambio', 'cambios'];
  return `${count} ${count === 1 ? one : other}`;
}

@Component({
  selector: 'relay-settings-security',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, SettingsHead, CardHead, Callout, SettingsSkeleton, AccessSection],
  styles: [
    SECTION_STYLES,
    `
      .overview { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
      @media (max-width: 900px) { .overview { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .status-card { display: flex; flex-direction: column; gap: 4px; padding: 16px; border-radius: 14px;
        background-color: color-mix(in oklab, var(--tone) 7%, var(--color-container));
        box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 22%, transparent); }
      .status-icon { display: grid; place-items: center; width: 34px; height: 34px; margin-bottom: 6px; border-radius: 10px; font-size: 17px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 15%, transparent); }
      .status-value { font-size: 24px; font-weight: var(--font-weight-semibold); letter-spacing: -0.02em; line-height: 1.1; font-variant-numeric: tabular-nums; }
      .status-label { font-size: 11.5px; font-weight: var(--font-weight-medium); letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-secondary); }
      .set-text strong .tag-soft { margin-left: 6px; vertical-align: 1px; }
      .key-form { display: flex; flex-direction: column; gap: 12px; padding: 14px; border-radius: 12px; background-color: var(--color-surface-inset); }
      .scope-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
      @media (max-width: 720px) { .scope-options { grid-template-columns: minmax(0, 1fr); } }
      .scope { position: relative; display: flex; gap: 10px; align-items: center; padding: 10px 12px; border: 1px solid var(--border-secondary); border-radius: 10px;
        background-color: var(--color-container); cursor: pointer; }
      .scope input { position: absolute; opacity: 0; pointer-events: none; }
      .scope:has(input:checked) { border-color: var(--tone); box-shadow: 0 0 0 1px var(--tone); background-color: color-mix(in oklab, var(--tone) 6%, var(--color-container)); }
      .scope:has(input:focus-visible) { outline: 2px solid var(--tone); outline-offset: 2px; }
      .scope strong { display: block; font-size: 14px; font-weight: var(--font-weight-medium); }
      .scope small { color: var(--text-secondary); font-size: 12px; }
      .reveal { display: flex; flex-direction: column; gap: 8px; padding: 14px; border-radius: 12px;
        box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--color-green-500) 40%, transparent); background-color: color-mix(in oklab, var(--color-green-500) 8%, transparent); }
      .reveal strong { display: flex; align-items: center; gap: 6px; color: var(--color-green-500); }
      .reveal-key { display: flex; gap: 8px; align-items: center; }
      .reveal-key input { flex: 1; min-width: 0; padding: 8px 10px; border: 1px solid var(--border-secondary); border-radius: 8px;
        font-family: var(--font-mono); font-size: 13px; color: var(--text-primary); background-color: var(--color-container); }
      .proposal { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px 14px 18px; border-top: 1px solid var(--border-primary);
        box-shadow: inset 3px 0 0 var(--tone); }
      .proposal:first-child { border-top: 0; }
      .proposal .tag-soft { color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
      .proposal-head { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; }
      .groups { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 10px 12px; border-radius: 10px; list-style: none; font-size: 13px;
        background-color: var(--color-surface-inset); }
      .groups li { display: flex; gap: 8px; flex-wrap: wrap; }
      .groups .action { font-weight: var(--font-weight-semibold); }
      .groups .context { color: var(--text-secondary); }
      .details summary { cursor: pointer; font-size: 13px; font-weight: var(--font-weight-medium); color: var(--text-secondary); }
      .details table { width: 100%; margin-top: 6px; border-collapse: collapse; font-size: 12px; }
      .details td, .details th { padding: 5px 6px; border-top: 1px solid var(--border-primary); text-align: left; vertical-align: top; }
      .details th { font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-subdued); }
      .details .before { color: var(--color-red-500); text-decoration: line-through; text-decoration-color: color-mix(in oklab, var(--color-red-500) 40%, transparent); }
      .details .after { color: var(--color-green-500); }
    `,
  ],
  template: `
    <relay-settings-head icon="shield-check" tone="green" title="Seguridad" subtitle="Acceso a tu cuenta, sesiones abiertas, claves de API y aplicaciones conectadas." />
    @if (!ready()) {
      <relay-settings-skeleton shape="tiles:4 label card:2 card:2 label card:2 card:1 card:1" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    @if (status(); as current) {
      <div class="overview">
        <div class="status-card" [class]="'status-card ' + (current.mfa_enabled ? 'tone-green' : 'tone-orange')">
          <span class="status-icon"><relay-icon [name]="current.mfa_enabled ? 'shield-check' : 'triangle-alert'" /></span>
          <span class="status-value">{{ current.mfa_enabled ? 'Activa' : 'Inactiva' }}</span>
          <span class="status-label">Verificación en dos pasos</span>
        </div>
        <div class="status-card" [class]="'status-card ' + (current.passkey_count ? 'tone-green' : 'tone-gray')">
          <span class="status-icon"><relay-icon name="key-round" /></span>
          <span class="status-value">{{ current.passkey_count }}</span>
          <span class="status-label">Passkeys</span>
        </div>
        <div class="status-card tone-blue">
          <span class="status-icon"><relay-icon name="monitor" /></span>
          <span class="status-value">{{ current.sessions }}</span>
          <span class="status-label">Sesiones abiertas</span>
        </div>
        <div class="status-card tone-indigo">
          <span class="status-icon"><relay-icon name="key" /></span>
          <span class="status-value">{{ current.active_api_keys }}</span>
          <span class="status-label">Claves de API</span>
        </div>
      </div>
    }

    <p class="group-label">Acceso</p>
    <relay-settings-access (changed)="reloadStatus()" />

    <section class="card">
      <relay-card-head icon="monitor" tone="blue" title="Sesiones" subtitle="Navegadores y dispositivos con la sesión iniciada. Cerrar la de este navegador te devolverá a la entrada."
        [count]="sessions().length" [divided]="true" />
      <div class="set-list">
        @for (session of sessions(); track session.id; let first = $first) {
          <div class="set-row tone-blue">
            <span class="set-icon"><relay-icon name="monitor" /></span>
            <span class="set-text">
              <strong>Iniciada el {{ dateTime(session.created_at) }}@if (first) { <span class="tag-soft tone-green">Más reciente</span> }</strong>
              <small>Última actividad: {{ dateTime(session.updated_at) }}</small>
            </span>
            <span class="set-control">
              <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()"
                (click)="revokeSession(session)">{{ confirming() === session.id ? '¿Seguro?' : 'Cerrar' }}</button>
            </span>
          </div>
        } @empty {
          <p class="empty" style="padding: 14px 16px">{{ loaded() ? 'No hay sesiones abiertas.' : 'Cargando…' }}</p>
        }
      </div>
    </section>

    <p class="group-label">Integraciones</p>
    <section class="card">
      <relay-card-head icon="key" tone="indigo" title="Claves de API" subtitle="Para hojas de cálculo, scripts o asistentes que leen o escriben en Relay en tu nombre."
        [count]="apiKeys().length" [divided]="!creatingKey() && !createdKey()">
        @if (!creatingKey()) {
          <button type="button" class="button button--primary button--small" (click)="startKey()"><relay-icon name="plus" />Nueva clave</button>
        }
      </relay-card-head>
      @if (createdKey(); as created) {
        <div class="reveal" role="status">
          <strong><relay-icon name="circle-check" /> Clave «{{ created.name }}» creada</strong>
          <small class="muted">Cópiala ahora: por seguridad no se volverá a mostrar.</small>
          <div class="reveal-key">
            <input #keyField readonly [value]="created.key" aria-label="Clave de API" (focus)="keyField.select()" />
            <button type="button" class="button button--primary button--small" (click)="copyKey(keyField)">
              <relay-icon [name]="copied() ? 'check' : 'copy'" />{{ copied() ? 'Copiada' : 'Copiar' }}
            </button>
          </div>
          <div class="actions">
            <button type="button" class="button button--secondary button--small" (click)="createdKey.set(null)">Hecho</button>
          </div>
        </div>
      }
      @if (creatingKey()) {
        <form class="key-form" (ngSubmit)="createKey()">
          <label class="form-field">
            <span class="form-field__label">Nombre</span>
            <input class="form-field__input" name="key-name" placeholder="Por ejemplo, Hoja de presupuesto" [(ngModel)]="keyName" />
          </label>
          <div class="scope-options" role="radiogroup" aria-label="Permisos">
            <label class="scope tone-blue">
              <input type="radio" name="scope" value="read" [checked]="keyScope() === 'read'" (change)="keyScope.set('read')" />
              <span class="set-icon"><relay-icon name="eye" /></span>
              <span><strong>Solo lectura</strong><small>Consulta cuentas, movimientos e informes.</small></span>
            </label>
            <label class="scope tone-orange">
              <input type="radio" name="scope" value="read_write" [checked]="keyScope() === 'read_write'" (change)="keyScope.set('read_write')" />
              <span class="set-icon"><relay-icon name="pencil-line" /></span>
              <span><strong>Lectura y escritura</strong><small>Además crea y modifica movimientos y datos.</small></span>
            </label>
          </div>
          <div class="actions">
            <button type="button" class="button button--secondary button--small" (click)="creatingKey.set(false)">Cancelar</button>
            <button type="submit" class="button button--primary button--small" [disabled]="feedback.busy() || !keyName.trim()">
              <relay-icon name="key" />Crear clave
            </button>
          </div>
        </form>
      }
      <div class="set-list">
        @for (key of apiKeys(); track key.id) {
          <div class="set-row" [class.tone-orange]="key.scopes.includes('read_write')" [class.tone-blue]="!key.scopes.includes('read_write')">
            <span class="set-icon"><relay-icon name="key" /></span>
            <span class="set-text">
              <strong>{{ key.name }} <span class="tag-soft">{{ scopeLabel(key.scopes) }}</span></strong>
              <small>Último uso {{ key.last_used_at ? dateTime(key.last_used_at) : 'nunca' }}@if (key.expires_at) { · caduca {{ day(key.expires_at) }} }</small>
            </span>
            <span class="set-control">
              <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()"
                (click)="revokeKey(key)">{{ confirming() === key.id ? '¿Seguro?' : 'Revocar' }}</button>
            </span>
          </div>
        } @empty {
          <p class="empty" style="padding: 14px 16px">No tienes claves de API activas.</p>
        }
      </div>
    </section>

    <section class="card">
      <relay-card-head icon="list-checks" tone="orange" title="Cambios pendientes" subtitle="Lo que un asistente (MCP) ha propuesto. Tus datos no cambian hasta que lo apruebes."
        [count]="pendingCount()" [divided]="true">
        <button type="button" class="icon-button" aria-label="Actualizar" [disabled]="feedback.busy()" (click)="loadProposals()"><relay-icon name="refresh-cw" /></button>
      </relay-card-head>
      <div class="set-list">
        @for (proposal of proposals(); track proposal.id) {
          <div class="proposal" [style.--tone]="proposalStatus(proposal).tone">
            <div class="proposal-head">
              <span class="set-text">
                <strong>{{ proposal.credential_name || 'Asistente' }} <span class="tag-soft">{{ proposalStatus(proposal).label }}</span></strong>
                <small>{{ dateTime(proposal.created_at) }} · {{ proposal.operations_count }} operaciones@if (proposal.applied_count) { · {{ proposal.applied_count }} aplicadas }</small>
              </span>
              @if (proposal.review_token) {
                <span class="set-control">
                  <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="review(proposal, 'reject')">
                    {{ confirmingReview() === proposal.id + 'reject' ? '¿Descartar?' : 'Descartar' }}
                  </button>
                  @if (proposal.status === 'pending') {
                    <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || proposal.connection_unavailable"
                      (click)="review(proposal, 'approve')">
                      <relay-icon name="check" />{{ confirmingReview() === proposal.id + 'approve' ? '¿Aprobar todo?' : 'Aprobar' }}
                    </button>
                  }
                </span>
              }
            </div>
            @if (proposal.connection_unavailable) {
              <relay-callout kind="warning">La conexión del asistente ya no está disponible: puedes descartar la propuesta, pero no aprobarla.</relay-callout>
            }
            <ul class="groups">
              @for (group of proposal.groups; track $index) {
                <li>
                  <span class="action">{{ action(group) }}</span>
                  <span>{{ typeLabel(group) }}</span>
                  @if (groupContext(group); as context) {
                    <span class="context">{{ context }}</span>
                  }
                </li>
              }
            </ul>
            <details class="details">
              <summary>Ver el detalle de los cambios</summary>
              <table>
                <thead><tr><th>Elemento</th><th>Campo</th><th>Antes</th><th>Después</th></tr></thead>
                <tbody>
                  @for (group of proposal.groups; track $index) {
                    @for (detail of group.details; track $index) {
                      @for (change of detail.changes; track $index; let first = $first) {
                        <tr>
                          <td>{{ first ? (detail.name || detail.operation) : '' }}</td>
                          <td>{{ change.field }}</td>
                          <td class="before">{{ display(change.before) }}</td>
                          <td class="after">{{ display(change.after) }}</td>
                        </tr>
                      } @empty {
                        <tr><td>{{ detail.name || detail.operation }}</td><td colspan="3">—</td></tr>
                      }
                      @if (detail.error) {
                        <tr><td></td><td colspan="3" class="warn">{{ detail.error }}</td></tr>
                      }
                    }
                  }
                </tbody>
              </table>
            </details>
          </div>
        } @empty {
          <p class="empty" style="padding: 14px 16px">{{ proposalsLoaded() ? 'No hay propuestas de asistentes.' : 'Cargando…' }}</p>
        }
      </div>
    </section>

    <section class="card">
      <relay-card-head icon="link-2" tone="violet" title="Aplicaciones conectadas" subtitle="Aplicaciones a las que diste acceso con OAuth (por ejemplo, asistentes con MCP)."
        [count]="grants().length" [divided]="true" />
      <div class="set-list">
        @for (grant of grants(); track grant.id) {
          <div class="set-row tone-violet">
            <span class="set-icon"><relay-icon name="link-2" /></span>
            <span class="set-text">
              <strong>{{ grant.name || 'Aplicación' }}</strong>
              <small>{{ grant.scopes.join(', ') }} · desde {{ day(grant.created_at) }}</small>
            </span>
            <span class="set-control">
              <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()"
                (click)="revokeGrant(grant)">{{ confirming() === grant.id ? '¿Seguro?' : 'Desconectar' }}</button>
            </span>
          </div>
        } @empty {
          <p class="empty" style="padding: 14px 16px">No hay aplicaciones conectadas.</p>
        }
      </div>
    </section>
  `,
})
export class SecuritySection {
  private readonly api = inject(SettingsApi);
  protected readonly feedback = new Feedback();
  protected readonly status = signal<SecurityOverview | null>(null);
  protected readonly sessions = signal<UserSession[]>([]);
  protected readonly apiKeys = signal<ApiKey[]>([]);
  protected readonly grants = signal<OauthGrant[]>([]);
  protected readonly loaded = signal(false);
  protected readonly confirming = signal<string | null>(null);
  protected readonly dateTime = formatDateTime;
  protected readonly day = formatDay;
  protected readonly creatingKey = signal(false);
  protected readonly keyScope = signal<'read' | 'read_write'>('read');
  protected readonly createdKey = signal<CreatedApiKey | null>(null);
  protected readonly copied = signal(false);
  protected readonly proposals = signal<PendingChange[]>([]);
  protected readonly proposalsLoaded = signal(false);
  /** Every first request settled: the section shows its content at once. */
  protected readonly ready = computed(() => this.feedback.ready() && this.proposalsLoaded());
  protected readonly confirmingReview = signal<string | null>(null);
  protected keyName = '';
  protected readonly pendingCount = computed(() => this.proposals().filter((proposal) => proposal.status === 'pending').length);

  constructor() {
    void this.load().finally(() => this.feedback.ready.set(true));
    void this.loadProposals();
  }

  protected scopeLabel(scopes: string[]): string {
    if (scopes.includes('read_write')) return 'Lectura y escritura';
    if (scopes.includes('read')) return 'Solo lectura';
    return 'Sin permisos';
  }

  protected startKey(): void {
    this.keyName = '';
    this.keyScope.set('read');
    this.createdKey.set(null);
    this.creatingKey.set(true);
  }

  protected async createKey(): Promise<void> {
    const name = this.keyName.trim();
    if (!name) return;
    await this.feedback.run(null, async () => {
      const created = await this.api.createApiKey(name, this.keyScope());
      this.copied.set(false);
      this.createdKey.set(created);
      this.creatingKey.set(false);
      await this.load();
    });
  }

  /** Clipboard needs a secure context; on plain HTTP the field is selected for Ctrl+C. */
  protected async copyKey(field: HTMLInputElement): Promise<void> {
    field.select();
    try {
      await navigator.clipboard.writeText(field.value);
      this.copied.set(true);
    } catch {
      this.copied.set(document.execCommand?.('copy') ?? false);
    }
  }

  protected proposalStatus(proposal: PendingChange): { label: string; tone: string } {
    return CHANGE_STATUSES[proposal.status] ?? { label: proposal.status, tone: 'var(--color-gray-400)' };
  }

  protected action(group: PendingChangeGroup): string {
    return CHANGE_ACTIONS[group.action] ?? group.action;
  }

  protected typeLabel(group: PendingChangeGroup): string {
    return changeTypeLabel(group.type, group.count);
  }

  protected groupContext(group: PendingChangeGroup): string {
    const accounts = group.accounts.map((account) => account.name ?? 'cuenta no disponible').join(' → ');
    const parts = [accounts || group.names.join(', ')];
    if (group.amount && group.currency) parts.push(formatAmount(group.amount, group.currency));
    return parts.filter(Boolean).join(' · ');
  }

  protected display(value: unknown): string {
    if (value === null || value === undefined) return '—';
    if (Array.isArray(value)) return value.map((item) => this.display(item)).join(', ');
    if (typeof value === 'object') {
      const record = value as Record<string, unknown>;
      if ('label' in record) return String(record['label'] ?? '—');
      if ('proposed' in record) return `${record['proposed'] ?? 'nuevo'} (propuesto)`;
      if ('unavailable' in record) return 'No disponible';
      return JSON.stringify(value);
    }
    if (typeof value === 'boolean') return value ? 'Sí' : 'No';
    return String(value);
  }

  protected async review(proposal: PendingChange, decision: 'approve' | 'reject'): Promise<void> {
    const key = proposal.id + decision;
    if (this.confirmingReview() !== key) {
      this.confirmingReview.set(key);
      return;
    }
    this.confirmingReview.set(null);
    if (!proposal.review_token) return;
    await this.feedback.run(decision === 'approve' ? 'Propuesta aprobada; se aplicará en unos segundos' : 'Propuesta descartada', async () => {
      await this.api.reviewPendingChange(proposal.id, decision, proposal.review_token!);
      await this.loadProposals();
    });
  }

  protected async loadProposals(): Promise<void> {
    try {
      this.proposals.set(await this.api.pendingChanges());
    } catch (err) {
      this.feedback.error.set(errorMessage(err));
    } finally {
      this.proposalsLoaded.set(true);
    }
  }

  protected async revokeSession(session: UserSession): Promise<void> {
    if (!this.confirm(session.id)) return;
    await this.feedback.run('Sesión cerrada', async () => {
      await this.api.revokeSession(session.id);
      await this.load();
    });
  }

  protected async revokeKey(key: ApiKey): Promise<void> {
    if (!this.confirm(key.id)) return;
    await this.feedback.run('Clave revocada', async () => {
      await this.api.revokeApiKey(key.id);
      await this.load();
    });
  }

  protected async revokeGrant(grant: OauthGrant): Promise<void> {
    if (!this.confirm(grant.id)) return;
    await this.feedback.run('Aplicación desconectada', async () => {
      await this.api.revokeOauthGrant(grant.application_id);
      await this.load();
    });
  }

  /** First click arms the button, the second one confirms. */
  private confirm(id: string): boolean {
    if (this.confirming() === id) {
      this.confirming.set(null);
      return true;
    }
    this.confirming.set(id);
    return false;
  }

  /** Two-step verification or passkeys changed in the access card: refresh the tiles. */
  protected async reloadStatus(): Promise<void> {
    try {
      this.status.set(await this.api.security());
    } catch {
      // The tiles keep their previous figures; the access card already reported the change.
    }
  }

  private async load(): Promise<void> {
    await this.feedback.run(null, async () => {
      const [status, sessions, keys, grants] = await Promise.all([
        this.api.security(),
        this.api.sessions(),
        this.api.apiKeys(),
        this.api.oauthGrants(),
      ]);
      this.status.set(status);
      this.sessions.set(sessions);
      this.apiKeys.set(keys);
      this.grants.set(grants);
      this.loaded.set(true);
    });
  }
}

function formatAmount(amount: string, currency: string): string {
  try {
    return formatMoney(Math.round(Number(amount) * minorUnits(currency)), currency);
  } catch {
    return `${amount} ${currency}`;
  }
}
