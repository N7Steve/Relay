import { Component, type OnInit, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { Icon } from '../../shared/icon';
import { AuthApi } from './auth-api';
import { AUTH_STYLES, PasswordField } from './auth-ui';

const DISABLED_MESSAGE = 'El restablecimiento de contraseña está desactivado: esta instancia usa inicio de sesión único (SSO). Cambia la contraseña en tu proveedor de identidad.';

/** Asks for the reset email (classic /password_reset/new). The answer never says whether the email exists. */
@Component({
  selector: 'relay-password-reset-request',
  imports: [FormsModule, RouterLink, Icon],
  styles: [AUTH_STYLES],
  template: `
    <main class="auth">
      <section class="auth-card">
        <header class="auth-header">
          <img src="relay-logo.png" alt="" width="48" height="48" />
          <h1>Restablecer contraseña</h1>
          <p>Te enviaremos un enlace para elegir una contraseña nueva. Caduca a los 15 minutos.</p>
        </header>

        @if (disabled()) {
          <p class="form-error" role="alert">{{ disabledMessage }}</p>
        } @else if (sent()) {
          <div class="done" role="status">
            <relay-icon name="mail" />
            <p>Si hay una cuenta con <strong>{{ email.trim() }}</strong>, recibirás un correo con el enlace en unos minutos. Revisa también la carpeta de spam.</p>
            <button type="button" class="link-button" (click)="sent.set(false)">Usar otro correo</button>
          </div>
        } @else {
          <form class="stack" (ngSubmit)="submit()">
            <label class="field">
              <span>Correo electrónico</span>
              <input name="email" type="email" autocomplete="email" required [(ngModel)]="email" />
            </label>
            @if (error()) {
              <p class="form-error" role="alert">{{ error() }}</p>
            }
            <button class="button button--primary button--block" type="submit" [disabled]="busy() || !email.trim()">
              {{ busy() ? 'Enviando…' : 'Enviar enlace' }}
            </button>
          </form>
        }

        <p class="auth-footnote"><a routerLink="/login">Volver a entrar</a></p>
      </section>
    </main>
  `,
})
export class PasswordResetRequestPage implements OnInit {
  private readonly auth = inject(AuthApi);
  protected readonly disabledMessage = DISABLED_MESSAGE;
  protected readonly disabled = signal(false);
  protected readonly sent = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected email = '';

  ngOnInit(): void {
    this.auth.passwordReset().then(
      (status) => this.disabled.set(!status.enabled),
      () => undefined,
    );
  }

  protected async submit(): Promise<void> {
    const email = this.email.trim();
    if (!email) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.auth.requestPasswordReset(email);
      this.sent.set(true);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}

/** Sets the new password from the emailed link (classic /password_reset/edit?token=…). */
@Component({
  selector: 'relay-password-reset',
  imports: [FormsModule, RouterLink, Icon, PasswordField],
  styles: [AUTH_STYLES],
  template: `
    <main class="auth">
      <section class="auth-card">
        <header class="auth-header">
          <img src="relay-logo.png" alt="" width="48" height="48" />
          <h1>Elige una contraseña nueva</h1>
          <p>Mínimo 8 caracteres. Después entra con ella en Relay web o en Relay clásico.</p>
        </header>

        @if (loading()) {
          <p class="auth-footnote" role="status">Comprobando el enlace…</p>
        } @else if (disabled()) {
          <p class="form-error" role="alert">{{ disabledMessage }}</p>
        } @else if (done()) {
          <div class="done" role="status">
            <relay-icon name="circle-check" />
            <p>Contraseña cambiada. Ya puedes entrar con ella.</p>
            <a class="button button--primary button--block" routerLink="/login">Entrar</a>
          </div>
        } @else if (invalid()) {
          <p class="form-error" role="alert">El enlace no es válido o ha caducado (dura 15 minutos y solo sirve una vez).</p>
          <a class="button button--primary button--block" routerLink="/password_reset/new">Pedir otro enlace</a>
        } @else {
          <form class="stack" (ngSubmit)="submit()">
            <relay-password-field label="Contraseña nueva" [(value)]="password" />
            <relay-password-field label="Repite la contraseña" name="password_confirmation" [(value)]="confirmation" />
            @if (confirmation() && password() !== confirmation()) {
              <p class="form-error">Las contraseñas no coinciden.</p>
            }
            @if (error()) {
              <p class="form-error" role="alert">{{ error() }}</p>
            }
            <button class="button button--primary button--block" type="submit" [disabled]="busy() || !canSubmit()">
              {{ busy() ? 'Guardando…' : 'Cambiar contraseña' }}
            </button>
          </form>
        }

        <p class="auth-footnote"><a routerLink="/login">Volver a entrar</a></p>
      </section>
    </main>
  `,
})
export class PasswordResetPage implements OnInit {
  private readonly auth = inject(AuthApi);
  /** Token from the emailed link (?token=…). */
  readonly token = input<string>();
  protected readonly disabledMessage = DISABLED_MESSAGE;
  protected readonly loading = signal(true);
  protected readonly disabled = signal(false);
  protected readonly invalid = signal(false);
  protected readonly done = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly password = signal('');
  protected readonly confirmation = signal('');

  ngOnInit(): void {
    void this.check();
  }

  protected canSubmit(): boolean {
    return this.password().length >= 8 && this.password() === this.confirmation();
  }

  protected async submit(): Promise<void> {
    const token = this.token();
    if (!token || !this.canSubmit()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.auth.resetPassword(token, this.password(), this.confirmation());
      this.done.set(true);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private async check(): Promise<void> {
    const token = this.token();
    try {
      if (!token) {
        this.invalid.set(true);
        return;
      }
      const status = await this.auth.passwordReset(token);
      this.disabled.set(!status.enabled);
      this.invalid.set(status.token_valid === false);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
