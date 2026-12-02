import { Component, type ElementRef, computed, inject, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, type SafeUrl } from '@angular/platform-browser';
import { Api, errorMessage } from '../../core/api';
import { classicUrl } from '../../core/classic';
import { Icon } from '../../shared/icon';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES, formatDateTime, formatDay } from './shared';
import { Callout, CardHead } from './ui';

export interface Passkey {
  id: string;
  nickname: string;
  created_at: string;
  last_used_at: string | null;
}

export interface SsoIdentity {
  id: string;
  provider: string;
  label: string;
  email: string | null;
  last_authenticated_at: string | null;
}

export interface AccountSecurity {
  has_password: boolean;
  mfa_enabled: boolean;
  encryption_unconfigured: boolean;
  sso_available: boolean;
  sso_unlinkable: boolean;
  passkeys: Passkey[];
  sso_identities: SsoIdentity[];
}

interface MfaSetup {
  secret: string;
  provisioning_uri: string;
  qr_svg: string;
}

/** Enrolment step: scanning the QR, then showing the backup codes once. */
type Enrolment = { step: 'scan'; setup: MfaSetup; qr: SafeUrl } | { step: 'codes'; codes: string[] };

/** Enrolment errors by code, in the interface language whatever the browser asks the server for. */
const MFA_ERRORS: Record<string, string> = {
  invalid_code: 'Código incorrecto. Por seguridad se ha generado una clave nueva: vuelve a escanear el código QR.',
  code_already_used: 'Ese código ya se ha usado. Introduce el siguiente que muestre la app.',
};

/** Image source for the QR the server draws (an SVG document, shown through <img> so it never runs as markup). */
export function svgDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/**
 * Why a password change can't be sent yet, in the words the form shows, or null.
 * The server checks the same (AccountSecurityController#update_password).
 */
export function passwordProblem(current: string, password: string, confirmation: string, hasPassword: boolean): string | null {
  if (hasPassword && !current) return 'Escribe tu contraseña actual.';
  if (password.length < 8) return 'La nueva contraseña debe tener al menos 8 caracteres.';
  if (password !== confirmation) return 'Las contraseñas no coinciden.';
  return null;
}

/** Only digits and spaces, as authenticator apps show them; backup codes keep their letters. */
export function cleanCode(value: string): string {
  return value.replace(/\s+/g, '').trim();
}

/**
 * How the person enters Relay (classic Seguridad + /password/edit + /mfa/new):
 * password, two-step verification with QR and backup codes, passkeys and SSO
 * identities. Secrets live only in this component while a step is open and
 * are dropped as soon as it closes; nothing is stored or logged.
 */
@Component({
  selector: 'relay-settings-access',
  imports: [FormsModule, Icon, CardHead, Callout, ConfirmDialog],
  styles: [
    SECTION_STYLES,
    `
      :host { gap: 16px; }
      /* Not ".panel": that global class is the shell's accounts panel, hidden
         (opacity 0, fixed off-screen on narrow screens) together with it. */
      .access-step { display: flex; flex-direction: column; gap: 12px; margin: 0 16px 14px 62px; padding: 14px; border-radius: 12px;
        background-color: var(--color-surface-inset); animation: reveal 160ms ease-out; }
      @media (max-width: 640px) { .access-step { margin-left: 16px; } }
      .qr-grid { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 16px; align-items: start; }
      @media (max-width: 640px) { .qr-grid { grid-template-columns: minmax(0, 1fr); } }
      .qr { width: 184px; height: 184px; padding: 8px; border-radius: 12px; background-color: var(--color-white); }
      .secret { display: flex; gap: 8px; align-items: center; }
      .secret input, .codes li { font-family: var(--font-mono); font-size: 13px; }
      .secret input { flex: 1; min-width: 0; padding: 7px 10px; border: 1px solid var(--border-secondary); border-radius: 8px;
        color: var(--text-primary); background-color: var(--color-container); }
      .codes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
      .codes li { padding: 8px 10px; border-radius: 8px; text-align: center; background-color: var(--color-container); }
      .steps { margin: 0; padding-left: 18px; font-size: 13px; color: var(--text-secondary); }
    `,
  ],
  template: `
    @if (state()?.encryption_unconfigured) {
      <relay-callout kind="warning" icon="triangle-alert">El servidor no tiene configuradas las claves de cifrado de Active Record: los secretos de verificación
        se guardan sin cifrar. Define ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY, ACTIVE_RECORD_ENCRYPTION_DETERMINISTIC_KEY y ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT.</relay-callout>
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    <section class="card">
      <relay-card-head icon="lock" tone="green" title="Cómo entras en Relay" subtitle="Contraseña y verificación en dos pasos de tu usuario." [divided]="true" />
      <div class="set-list">
        <div class="set-row tone-blue">
          <span class="set-icon"><relay-icon name="key-round" /></span>
          <span class="set-text"><strong>Contraseña</strong><small>Cámbiala periódicamente y no la reutilices en otros servicios.</small></span>
          <span class="set-control">
            <button type="button" class="button button--outline button--small" [attr.aria-expanded]="changingPassword()" (click)="togglePassword()">
              {{ changingPassword() ? 'Cancelar' : 'Cambiar' }}
            </button>
          </span>
        </div>
        @if (changingPassword()) {
          <form class="access-step motion-expand" animate.leave="motion-collapse" (ngSubmit)="savePassword()">
            <div class="fields">
              @if (state()?.has_password !== false) {
                <label class="form-field wide">
                  <span class="form-field__label">Contraseña actual</span>
                  <input #currentField class="form-field__input" type="password" name="current" autocomplete="current-password" required [(ngModel)]="currentPassword" />
                </label>
              }
              <label class="form-field">
                <span class="form-field__label">Nueva contraseña</span>
                <input #newField class="form-field__input" type="password" name="new" autocomplete="new-password" minlength="8" required [(ngModel)]="newPassword" />
                <small class="set-text"><span>Mínimo 8 caracteres.</span></small>
              </label>
              <label class="form-field">
                <span class="form-field__label">Repite la nueva contraseña</span>
                <input #confirmField class="form-field__input" type="password" name="confirm" autocomplete="new-password" required [(ngModel)]="confirmPassword" />
              </label>
            </div>
            @if (confirmPassword && newPassword !== confirmPassword) {
              <small class="warn">Las contraseñas no coinciden.</small>
            }
            <div class="actions">
              <button type="submit" class="button button--primary" [disabled]="feedback.busy()">
                <relay-icon name="check" />Guardar contraseña
              </button>
            </div>
          </form>
        }

        <div class="set-row" [class.tone-green]="state()?.mfa_enabled" [class.tone-orange]="!state()?.mfa_enabled">
          <span class="set-icon"><relay-icon name="smartphone" /></span>
          <span class="set-text">
            <strong>Verificación en dos pasos
              <span class="tag-soft" [class.tone-green]="state()?.mfa_enabled" [class.tone-orange]="!state()?.mfa_enabled">{{ state()?.mfa_enabled ? 'Activa' : 'Recomendada' }}</span>
            </strong>
            <small>{{ state()?.mfa_enabled ? 'Al entrar se pide un código de tu app de autenticación o un código de respaldo.' : 'Añade un código de una app de autenticación al entrar.' }}</small>
          </span>
          <span class="set-control">
            @if (state()?.mfa_enabled) {
              <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()" (click)="confirming.set('mfa')">Desactivar</button>
            } @else if (!enrolment()) {
              <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || !state()" (click)="startMfa()">Activar</button>
            }
          </span>
        </div>
        @if (enrolment(); as current) {
          <div class="access-step">
            @if (current.step === 'scan') {
              <div class="qr-grid">
                <img class="qr" [src]="current.qr" alt="Código QR para la app de autenticación" width="184" height="184" />
                <div class="set-text" style="gap: 10px">
                  <ol class="steps">
                    <li>Escanea el código con tu app de autenticación (Google Authenticator, 1Password, Authy…).</li>
                    <li>Si no puedes escanearlo, escribe esta clave en la app.</li>
                    <li>Introduce el código de 6 dígitos que muestra la app.</li>
                  </ol>
                  <div class="secret">
                    <input #secretField readonly aria-label="Clave secreta" [value]="current.setup.secret" />
                    <button type="button" class="icon-button" aria-label="Copiar clave" (click)="copy(secretField)"><relay-icon [name]="copied() ? 'check' : 'copy'" /></button>
                  </div>
                  <form class="inline-form" (ngSubmit)="enableMfa()">
                    <label class="form-field">
                      <span class="form-field__label">Código de verificación</span>
                      <input class="form-field__input" name="code" inputmode="numeric" autocomplete="one-time-code" required [(ngModel)]="code" />
                    </label>
                    <span class="actions" style="align-items: flex-end">
                      <button type="button" class="button button--secondary" (click)="enrolment.set(null)">Cancelar</button>
                      <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !code.trim()">Verificar y activar</button>
                    </span>
                  </form>
                </div>
              </div>
            } @else {
              <relay-callout kind="success" icon="shield-check">Verificación en dos pasos activada. Guarda estos códigos de respaldo en un lugar seguro: cada uno sirve una vez si pierdes el
                móvil y no se volverán a mostrar.</relay-callout>
              <ul class="codes">
                @for (backup of current.codes; track backup) {
                  <li>{{ backup }}</li>
                }
              </ul>
              <div class="actions">
                <button type="button" class="button button--primary" (click)="enrolment.set(null)">Ya los he guardado</button>
              </div>
            }
          </div>
        }
      </div>
    </section>

    @if (state()?.mfa_enabled) {
      <section class="card">
        <relay-card-head icon="fingerprint" tone="violet" title="Passkeys" subtitle="Llaves de seguridad o la huella del dispositivo como segundo paso o para entrar sin contraseña."
          [count]="state()!.passkeys.length" [divided]="true">
          <a class="button button--outline button--small" [href]="classic('/settings/security')"><relay-icon name="plus" />Añadir en Relay clásico</a>
        </relay-card-head>
        <div class="set-list">
          @for (passkey of state()!.passkeys; track passkey.id) {
            <div class="set-row tone-violet">
              <span class="set-icon"><relay-icon name="fingerprint" /></span>
              <span class="set-text"><strong>{{ passkey.nickname }}</strong>
                <small>Añadida el {{ day(passkey.created_at) }}@if (passkey.last_used_at) { · último uso {{ dateTime(passkey.last_used_at) }} }</small></span>
              <span class="set-control">
                <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()" (click)="removingPasskey.set(passkey)">Quitar</button>
              </span>
            </div>
          } @empty {
            <p class="empty" style="padding: 14px 16px">No tienes passkeys. Se registran desde el navegador en Relay clásico, que es el sitio al que quedan asociadas.</p>
          }
        </div>
      </section>
    }

    @if (state()?.sso_available) {
      <section class="card">
        <relay-card-head icon="link-2" tone="blue" title="Inicio de sesión único (SSO)" subtitle="Proveedores de identidad vinculados a tu usuario."
          [count]="state()!.sso_identities.length" [divided]="true" />
        <div class="set-list">
          @for (identity of state()!.sso_identities; track identity.id) {
            <div class="set-row tone-blue">
              <span class="set-icon"><relay-icon name="key" /></span>
              <span class="set-text"><strong>{{ identity.label }}</strong>
                <small>{{ identity.email || 'Sin correo' }} · último acceso {{ identity.last_authenticated_at ? dateTime(identity.last_authenticated_at) : 'nunca' }}</small></span>
              <span class="set-control">
                @if (state()!.sso_unlinkable) {
                  <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="unlinking.set(identity)">
                    <relay-icon name="unlink" />Desvincular</button>
                }
              </span>
            </div>
          } @empty {
            <p class="empty" style="padding: 14px 16px">No hay identidades vinculadas. Entra con un proveedor SSO desde la pantalla de acceso para vincularlo.</p>
          }
        </div>
        @if (!state()!.sso_unlinkable && state()!.sso_identities.length) {
          <relay-callout kind="warning" icon="triangle-alert">Es tu único modo de entrar: define una contraseña antes de desvincularla.</relay-callout>
        }
      </section>
    }

    @if (confirming() === 'mfa') {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Desactivar la verificación en dos pasos?" action="Desactivar" [busy]="feedback.busy()"
        body="Tu cuenta quedará protegida solo por la contraseña. También se quitarán tus passkeys y los códigos de respaldo dejarán de valer."
        (confirmed)="disableMfa()" (cancelled)="confirming.set(null)" />
    }
    @if (removingPasskey(); as passkey) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Quitar la passkey?" action="Quitar" [busy]="feedback.busy()"
        [body]="'«' + passkey.nickname + '» dejará de servir para entrar en Relay.'" (confirmed)="removePasskey(passkey)" (cancelled)="removingPasskey.set(null)" />
    }
    @if (unlinking(); as identity) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Desvincular la identidad?" action="Desvincular" [busy]="feedback.busy()"
        [body]="'Ya no podrás entrar con ' + identity.label + ' hasta que la vuelvas a vincular.'" (confirmed)="unlink(identity)" (cancelled)="unlinking.set(null)" />
    }
  `,
})
export class AccessSection {
  private readonly api = inject(Api);
  private readonly sanitizer = inject(DomSanitizer);
  /** Tells the parent the status tiles (MFA, passkeys) changed. */
  readonly changed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly state = signal<AccountSecurity | null>(null);
  protected readonly enrolment = signal<Enrolment | null>(null);
  protected readonly changingPassword = signal(false);
  protected readonly confirming = signal<'mfa' | null>(null);
  protected readonly removingPasskey = signal<Passkey | null>(null);
  protected readonly unlinking = signal<SsoIdentity | null>(null);
  protected readonly copied = signal(false);
  protected readonly ready = computed(() => this.state() !== null);
  protected readonly classic = classicUrl;
  protected readonly dateTime = formatDateTime;
  protected readonly day = formatDay;
  protected currentPassword = '';
  protected newPassword = '';
  protected confirmPassword = '';
  protected code = '';
  private readonly currentField = viewChild<ElementRef<HTMLInputElement>>('currentField');
  private readonly newField = viewChild<ElementRef<HTMLInputElement>>('newField');
  private readonly confirmField = viewChild<ElementRef<HTMLInputElement>>('confirmField');

  constructor() {
    void this.feedback.load(async () => this.state.set(await this.api.get<AccountSecurity>('/account_security')));
  }

  protected togglePassword(): void {
    this.changingPassword.update((open) => !open);
    this.currentPassword = this.newPassword = this.confirmPassword = '';
  }

  protected async savePassword(): Promise<void> {
    // What the fields show, not only the bound models: a password manager may fill
    // them without an input event, which left the models (and the request) empty.
    const current = this.currentField()?.nativeElement.value ?? this.currentPassword;
    const password = this.newField()?.nativeElement.value ?? this.newPassword;
    const confirmation = this.confirmField()?.nativeElement.value ?? this.confirmPassword;
    const problem = passwordProblem(current, password, confirmation, this.state()?.has_password !== false);
    if (problem) {
      this.feedback.notice.set(null);
      this.feedback.error.set(problem);
      return;
    }
    const ok = await this.feedback.run('Contraseña cambiada', async () => {
      await this.api.patch('/account_security/password', {
        user: { password_challenge: current, password, password_confirmation: confirmation },
      });
    });
    this.currentPassword = '';
    if (ok) this.togglePassword();
  }

  protected async startMfa(): Promise<void> {
    await this.feedback.run(null, () => this.loadSetup());
  }

  protected async enableMfa(): Promise<void> {
    this.feedback.busy.set(true);
    this.feedback.error.set(null);
    try {
      const result = await this.api.post<{ backup_codes: string[] }>('/account_security/mfa', { code: cleanCode(this.code) });
      this.code = '';
      this.enrolment.set({ step: 'codes', codes: result.backup_codes });
      await this.reload();
    } catch (err) {
      this.code = '';
      const body = (err as { error?: { error?: string; restart?: boolean } })?.error;
      this.feedback.error.set(MFA_ERRORS[body?.error ?? ''] ?? errorMessage(err));
      // A wrong code discards the pending secret (as classic does): show the new one to scan.
      if (body?.restart) await this.loadSetup().catch(() => this.enrolment.set(null));
    } finally {
      this.feedback.busy.set(false);
    }
  }

  protected async disableMfa(): Promise<void> {
    const ok = await this.feedback.run('Verificación en dos pasos desactivada', async () => {
      this.state.set(await this.api.delete<AccountSecurity>('/account_security/mfa'));
      this.changed.emit();
    });
    if (ok) this.confirming.set(null);
  }

  protected async removePasskey(passkey: Passkey): Promise<void> {
    const ok = await this.feedback.run('Passkey quitada', async () => {
      this.state.set(await this.api.delete<AccountSecurity>(`/account_security/passkeys/${passkey.id}`));
      this.changed.emit();
    });
    if (ok) this.removingPasskey.set(null);
  }

  protected async unlink(identity: SsoIdentity): Promise<void> {
    const ok = await this.feedback.run(`${identity.label} desvinculado`, async () => {
      this.state.set(await this.api.delete<AccountSecurity>(`/account_security/sso_identities/${identity.id}`));
    });
    if (ok) this.unlinking.set(null);
  }

  /** Clipboard needs a secure context; on plain HTTP the field is selected for Ctrl+C. */
  protected async copy(field: HTMLInputElement): Promise<void> {
    field.select();
    try {
      await navigator.clipboard.writeText(field.value);
      this.copied.set(true);
    } catch {
      this.copied.set(document.execCommand?.('copy') ?? false);
    }
  }

  private async loadSetup(): Promise<void> {
    const setup = await this.api.post<MfaSetup>('/account_security/mfa/setup');
    this.copied.set(false);
    this.enrolment.set({ step: 'scan', setup, qr: this.sanitizer.bypassSecurityTrustUrl(svgDataUrl(setup.qr_svg)) });
  }

  private async reload(): Promise<void> {
    this.state.set(await this.api.get<AccountSecurity>('/account_security'));
    this.changed.emit();
  }
}
