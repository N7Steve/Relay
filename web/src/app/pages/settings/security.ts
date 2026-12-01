import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { type ApiKey, type CreatedApiKey, type OauthGrant, type SecurityOverview, SettingsApi, type UserSession } from '../../core/settings';
import { Icon } from '../../shared/icon';
import { AccessSection } from './access';
import { Feedback, SECTION_STYLES, formatDateTime, formatDay } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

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
    `,
  ],
  template: `
    <relay-settings-head icon="shield-check" tone="green" title="Seguridad" subtitle="Acceso a tu cuenta, sesiones abiertas, claves de API y aplicaciones conectadas." />
    @if (!ready()) {
      <relay-settings-skeleton shape="tiles:4 label card:2 card:2 label card:2 card:1" />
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
            <input class="form-field__input" name="key-name" placeholder="Por ejemplo, Hoja de gastos" [(ngModel)]="keyName" />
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
  protected readonly ready = this.feedback.ready;
  protected keyName = '';

  constructor() {
    void this.load().finally(() => this.feedback.ready.set(true));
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

