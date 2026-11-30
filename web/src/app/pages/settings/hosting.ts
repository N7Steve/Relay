import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { Icon } from '../../shared/icon';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES, formatDateTime } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

export type OnboardingState = 'open' | 'closed' | 'invite_only';

export interface HostingSettings {
  super_admin: boolean;
  external_logos_enabled: boolean;
  external_reference_rates_enabled: boolean;
  brand_fetch: { configured: boolean; environment_override: boolean; high_res_logos: boolean; high_res_environment_override: boolean };
  auto_sync_enabled: boolean;
  auto_sync_time: string;
  auto_sync_timezone: string;
  require_email_confirmation: boolean;
  onboarding_state?: OnboardingState;
  invite_only_default_family_id?: string | null;
  families?: { id: string; name: string }[];
  invite_codes?: { id: string; token: string; created_at: string }[];
}

export const ONBOARDING_STATES: { value: OnboardingState; label: string; hint: string }[] = [
  { value: 'open', label: 'Abierto', hint: 'Cualquiera puede crear una cuenta.' },
  { value: 'closed', label: 'Cerrado', hint: 'Solo entran los usuarios invitados a un hogar.' },
  { value: 'invite_only', label: 'Con código de invitación', hint: 'Hace falta uno de los códigos de abajo.' },
];

/** Self-hosting (classic /settings/hosting): registration, logos, rates, automatic sync and cache. Administrators only. */
@Component({
  selector: 'relay-settings-hosting',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [FormsModule, Icon, ConfirmDialog, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      .key-form { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; padding: 12px 16px 14px; border-top: 1px solid var(--border-primary); }
      .key-form .form-field { flex: 1 1 240px; }
      .code { font-family: var(--font-mono); font-size: 14px; letter-spacing: 0.06em; }
      .time { width: 120px; padding: 6px 8px; font-size: 13.5px; }
      .steps { margin: 6px 0 0; padding-left: 18px; font-size: 12.5px; color: var(--text-secondary); }
    `,
  ],
  template: `
    <relay-settings-head icon="server" tone="gray" title="Self-hosting" subtitle="Ajustes de este servidor de Relay: registro, logotipos, sincronización y caché." />
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="label card:3 card:2 label card:2 card:1" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    @if (settings(); as current) {
      @if (current.super_admin) {
        <p class="group-label">Registro</p>
        <section class="card">
          <relay-card-head icon="user-plus" tone="indigo" title="Quién puede registrarse" [divided]="true" />
          <div class="set-list">
            <div class="set-row tone-indigo">
              <span class="set-icon"><relay-icon name="log-in" /></span>
              <span class="set-text"><strong>Registro de usuarios</strong><small>{{ stateHint(current.onboarding_state) }}</small></span>
              <span class="set-control">
                <select class="select inline-select" aria-label="Registro de usuarios" [ngModel]="current.onboarding_state" [disabled]="feedback.busy()"
                  (ngModelChange)="update({ onboarding_state: $event })">
                  @for (option of states; track option.value) {
                    <option [value]="option.value">{{ option.label }}</option>
                  }
                </select>
              </span>
            </div>
            <div class="set-row tone-green">
              <span class="set-icon"><relay-icon name="mail" /></span>
              <span class="set-text"><strong>Confirmar el correo al registrarse</strong><small>Los usuarios nuevos deben verificar su dirección.</small></span>
              <span class="set-control">
                <button type="button" class="switch" role="switch" aria-label="Confirmar el correo" [attr.aria-checked]="current.require_email_confirmation"
                  [disabled]="feedback.busy()" (click)="update({ require_email_confirmation: !current.require_email_confirmation })"></button>
              </span>
            </div>
            @if (current.onboarding_state === 'invite_only') {
              <div class="set-row tone-orange">
                <span class="set-icon"><relay-icon name="house" /></span>
                <span class="set-text"><strong>Hogar por defecto</strong><small>Hogar al que se unen quienes se registran con un código.</small></span>
                <span class="set-control">
                  <select class="select inline-select" aria-label="Hogar por defecto" [ngModel]="current.invite_only_default_family_id || ''" [disabled]="feedback.busy()"
                    (ngModelChange)="update({ invite_only_default_family_id: $event })">
                    <option value="">Ninguno (crean el suyo)</option>
                    @for (family of current.families; track family.id) {
                      <option [value]="family.id">{{ family.name }}</option>
                    }
                  </select>
                </span>
              </div>
            }
          </div>
        </section>

        @if (current.onboarding_state === 'invite_only') {
          <section class="card">
            <relay-card-head icon="ticket" tone="violet" title="Códigos de invitación" subtitle="Cada código sirve para un registro y desaparece al usarse."
              [count]="current.invite_codes?.length ?? 0" [divided]="true">
              <button type="button" class="button button--primary button--small" [disabled]="feedback.busy()" (click)="generateCode()"><relay-icon name="plus" />Generar</button>
            </relay-card-head>
            <div class="set-list">
              @for (code of current.invite_codes; track code.id) {
                <div class="set-row tone-violet">
                  <span class="set-icon"><relay-icon name="ticket" /></span>
                  <span class="set-text"><strong class="code">{{ code.token }}</strong><small>Creado el {{ dateTime(code.created_at) }}</small></span>
                  <span class="set-control">
                    <button type="button" class="icon-button" [attr.aria-label]="'Borrar el código ' + code.token" [disabled]="feedback.busy()" (click)="deleteCode(code.id)">
                      <relay-icon name="trash-2" /></button>
                  </span>
                </div>
              } @empty {
                <p class="empty" style="padding: 14px 16px">No hay códigos. Genera uno para invitar a alguien.</p>
              }
            </div>
          </section>
        }
      }

      <p class="group-label">Servicios</p>
      <section class="card">
        <relay-card-head icon="store" tone="yellow" title="Logotipos de comercios" subtitle="Brandfetch pone el logotipo de cada comercio y banco." [divided]="true" />
        <div class="set-list">
          <div class="set-row tone-yellow">
            <span class="set-icon"><relay-icon name="globe" /></span>
            <span class="set-text"><strong>Descargar logotipos</strong><small>Relay consulta Brandfetch con el nombre o la web del comercio.</small></span>
            <span class="set-control">
              <button type="button" class="switch" role="switch" aria-label="Descargar logotipos" [attr.aria-checked]="current.external_logos_enabled"
                [disabled]="feedback.busy()" (click)="update({ external_logos_enabled: !current.external_logos_enabled })"></button>
            </span>
          </div>
          <div class="set-row tone-blue">
            <span class="set-icon"><relay-icon name="key" /></span>
            <span class="set-text">
              <strong>Client ID de Brandfetch
                <span class="tag-soft" [class.tone-green]="current.brand_fetch.configured" [class.tone-gray]="!current.brand_fetch.configured">
                  {{ current.brand_fetch.environment_override ? 'Fijado por el entorno' : current.brand_fetch.configured ? 'Configurado' : 'Sin configurar' }}</span>
              </strong>
              <small>Se guarda en el servidor y no se vuelve a mostrar.</small>
              @if (!current.brand_fetch.configured) {
                <ol class="steps">
                  <li>Crea una cuenta gratuita de desarrollador en <a class="link" href="https://brandfetch.com/developers" target="_blank" rel="noopener noreferrer">brandfetch.com</a>.</li>
                  <li>Abre la página <a class="link" href="https://developers.brandfetch.com/dashboard/logo-api" target="_blank" rel="noopener noreferrer">Logo API</a>.</li>
                  <li>Revela tu Client ID en «Your Client ID» y pégalo abajo.</li>
                </ol>
              }
            </span>
            <span class="set-control">
              @if (current.brand_fetch.configured && !current.brand_fetch.environment_override) {
                <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()" (click)="update({ brand_fetch_client_id: '' }, 'Client ID borrado')">Borrar</button>
              }
            </span>
          </div>
          @if (!current.brand_fetch.environment_override) {
            <form class="key-form" (ngSubmit)="saveKey()">
              <label class="form-field">
                <span class="form-field__label">{{ current.brand_fetch.configured ? 'Sustituir el Client ID' : 'Client ID' }}</span>
                <input class="form-field__input" type="password" name="brand_fetch" autocomplete="new-password" placeholder="Pega el Client ID" [(ngModel)]="brandKey" />
              </label>
              <button type="submit" class="button button--secondary" [disabled]="feedback.busy() || !brandKey.trim()">Guardar</button>
            </form>
          }
          <div class="set-row tone-violet">
            <span class="set-icon"><relay-icon name="sparkles" /></span>
            <span class="set-text"><strong>Logotipos en alta resolución</strong><small>Logotipos de 120×120 en lugar de 40×40, más nítidos en pantallas de alta densidad.</small></span>
            <span class="set-control">
              <button type="button" class="switch" role="switch" aria-label="Logotipos en alta resolución" [attr.aria-checked]="current.brand_fetch.high_res_logos"
                [disabled]="feedback.busy() || current.brand_fetch.high_res_environment_override"
                (click)="update({ brand_fetch_high_res_logos: !current.brand_fetch.high_res_logos })"></button>
            </span>
          </div>
        </div>
      </section>

      <section class="card">
        <relay-card-head icon="percent" tone="green" title="Tipos de referencia" [divided]="true" />
        <div class="set-list">
          <div class="set-row tone-green">
            <span class="set-icon"><relay-icon name="chart-line" /></span>
            <span class="set-text"><strong>Importar tipos de referencia</strong><small>Descarga el Euríbor y otros índices para revisar préstamos de tipo variable.</small></span>
            <span class="set-control">
              <button type="button" class="switch" role="switch" aria-label="Importar tipos de referencia" [attr.aria-checked]="current.external_reference_rates_enabled"
                [disabled]="feedback.busy()" (click)="update({ external_reference_rates_enabled: !current.external_reference_rates_enabled })"></button>
            </span>
          </div>
        </div>
      </section>

      <p class="group-label">Mantenimiento</p>
      <section class="card">
        <relay-card-head icon="refresh-cw" tone="orange" title="Sincronización automática" [divided]="true" />
        <div class="set-list">
          <div class="set-row tone-orange">
            <span class="set-icon"><relay-icon name="refresh-cw" /></span>
            <span class="set-text"><strong>Sincronizar cada día</strong><small>Actualiza las cuentas conectadas y recalcula los saldos.</small></span>
            <span class="set-control">
              <button type="button" class="switch" role="switch" aria-label="Sincronizar cada día" [attr.aria-checked]="current.auto_sync_enabled"
                [disabled]="feedback.busy()" (click)="update({ auto_sync_enabled: !current.auto_sync_enabled })"></button>
            </span>
          </div>
          <div class="set-row tone-blue">
            <span class="set-icon"><relay-icon name="clock" /></span>
            <span class="set-text"><strong>Hora</strong><small>En la zona horaria del hogar ({{ current.auto_sync_timezone }}).</small></span>
            <span class="set-control">
              <input class="select time" type="time" name="sync_time" aria-label="Hora de sincronización" [disabled]="feedback.busy() || !current.auto_sync_enabled"
                [ngModel]="current.auto_sync_time" (change)="setTime($any($event.target).value)" />
            </span>
          </div>
        </div>
      </section>

      <section class="card card--danger">
        <relay-card-head icon="eraser" tone="red" title="Vaciar la caché" subtitle="Borra los datos calculados del hogar (saldos, informes, logotipos) para que se regeneren. No elimina movimientos." [divided]="true">
          <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()" (click)="clearing.set(true)">Vaciar caché</button>
        </relay-card-head>
      </section>
    }

    @if (clearing()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Vaciar la caché?" action="Vaciar caché" [busy]="feedback.busy()"
        body="Relay volverá a calcular los datos del hogar en segundo plano; durante unos minutos algunas cifras pueden tardar en aparecer."
        (confirmed)="clearCache()" (cancelled)="clearing.set(false)" />
    }
  `,
})
export class HostingSection {
  private readonly api = inject(Api);
  protected readonly feedback = new Feedback();
  protected readonly settings = signal<HostingSettings | null>(null);
  protected readonly clearing = signal(false);
  protected readonly states = ONBOARDING_STATES;
  protected readonly dateTime = formatDateTime;
  protected brandKey = '';

  constructor() {
    void this.feedback.load(async () => this.settings.set(await this.api.get<HostingSettings>('/hosting')));
  }

  protected stateHint(state: OnboardingState | undefined): string {
    return ONBOARDING_STATES.find((option) => option.value === state)?.hint ?? '';
  }

  protected async update(setting: Record<string, unknown>, message = 'Ajuste guardado'): Promise<void> {
    await this.feedback.run(message, async () => {
      this.settings.set(await this.api.patch<HostingSettings>('/hosting', { setting }));
    });
  }

  protected async saveKey(): Promise<void> {
    const key = this.brandKey.trim();
    this.brandKey = '';
    if (key) await this.update({ brand_fetch_client_id: key }, 'Client ID guardado');
  }

  protected setTime(value: string): void {
    if (value && value !== this.settings()?.auto_sync_time) void this.update({ auto_sync_time: value });
  }

  protected async generateCode(): Promise<void> {
    await this.feedback.run('Código generado', async () => {
      this.settings.set(await this.api.post<HostingSettings>('/hosting/invite_codes'));
    });
  }

  protected async deleteCode(id: string): Promise<void> {
    await this.feedback.run('Código borrado', async () => {
      this.settings.set(await this.api.delete<HostingSettings>(`/hosting/invite_codes/${id}`));
    });
  }

  protected async clearCache(): Promise<void> {
    const ok = await this.feedback.run('Vaciado de caché en marcha', async () => {
      await this.api.delete('/hosting/cache');
    });
    if (ok) this.clearing.set(false);
  }
}
