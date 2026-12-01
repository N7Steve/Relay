import { Component, ElementRef, type OnInit, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { Session } from '../core/session';
import { Icon } from '../shared/icon';
import { AuthApi, INVITED_ROLE_LABELS, type InvitationSummary } from './auth/auth-api';
import { AUTH_STYLES } from './auth/auth-ui';
import { safeReturnPath } from './auth/password-rules';

@Component({
  selector: 'relay-login',
  imports: [FormsModule, RouterLink, Icon],
  styles: [AUTH_STYLES],
  template: `
    <main class="auth">
      <section class="auth-card">
        <header class="auth-header">
          <img src="relay-logo.png" alt="" width="48" height="48" />
          <h1>{{ mfa() ? 'Verificación en dos pasos' : 'Entrar en Relay' }}</h1>
          <p>
            {{
              mfa()
                ? 'Introduce el código de tu app de autenticación o un código de respaldo.'
                : 'La misma cuenta y la misma sesión que Relay clásico.'
            }}
          </p>
        </header>

        @if (invite(); as current) {
          <div class="invite-banner">
            <relay-icon name="user-plus" />
            <span>
              Al entrar con <strong>{{ current.email }}</strong> te unirás a
              <strong>{{ current.family_name || 'su hogar' }}</strong> como {{ roleLabel(current) }}.
            </span>
          </div>
        }

        @if (!mfa()) {
          <form class="stack" (ngSubmit)="signIn()">
            <label class="field">
              <span>Correo electrónico</span>
              <input
                #emailInput
                name="email"
                type="email"
                autocomplete="username"
                required
                [(ngModel)]="email"
              />
            </label>
            <label class="field">
              <span>Contraseña</span>
              <input
                name="password"
                type="password"
                autocomplete="current-password"
                required
                [(ngModel)]="password"
              />
            </label>
            @if (error()) {
              <p class="form-error" role="alert">{{ error() }}</p>
            }
            <button class="button button--primary button--block" type="submit" [disabled]="busy()">
              {{ busy() ? 'Entrando…' : 'Entrar' }}
            </button>
            <div class="auth-links">
              <a routerLink="/password_reset/new">¿Has olvidado la contraseña?</a>
              @if (signupOpen()) {
                <a routerLink="/registration/new" [queryParams]="invitation() ? { invitation: invitation() } : {}">Crear una cuenta</a>
              }
            </div>
          </form>
        } @else {
          <form class="stack" (ngSubmit)="verify()">
            <label class="field">
              <span>Código</span>
              <input
                #codeInput
                name="code"
                inputmode="numeric"
                autocomplete="one-time-code"
                required
                [(ngModel)]="code"
              />
            </label>
            @if (error()) {
              <p class="form-error" role="alert">{{ error() }}</p>
            }
            <button class="button button--primary button--block" type="submit" [disabled]="busy()">
              {{ busy() ? 'Verificando…' : 'Verificar' }}
            </button>
          </form>
        }

        <p class="auth-footnote">
          ¿Usas SSO o una passkey?
          <a [href]="classicLogin">Entra en Relay clásico</a> y vuelve: la sesión es la misma.
        </p>
      </section>
    </main>
  `,
})
export class LoginPage implements OnInit {
  private readonly session = inject(Session);
  private readonly auth = inject(AuthApi);
  private readonly router = inject(Router);
  readonly returnUrl = input<string>();
  /** Token of an invitation link: joins its family once signed in (?invitation=…). */
  readonly invitation = input<string>();
  private readonly codeInput = viewChild<ElementRef<HTMLInputElement>>('codeInput');

  protected email = '';
  protected password = '';
  protected code = '';
  protected readonly mfa = signal(this.session.mfaRequired());
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly signupOpen = signal(false);
  protected readonly invite = signal<InvitationSummary | null>(null);
  protected readonly classicLogin = classicUrl('/sessions/new');

  ngOnInit(): void {
    // Only to show the sign-up link and the invitation; signing in never waits for it.
    this.auth.signupPolicy(this.invitation()).then(
      (policy) => {
        this.signupOpen.set(policy.signup_open);
        this.invite.set(policy.invitation);
        if (policy.invitation && !this.email) this.email = policy.invitation.email;
      },
      () => undefined,
    );
  }

  protected roleLabel(invite: InvitationSummary): string {
    return INVITED_ROLE_LABELS[invite.role] ?? invite.role;
  }

  protected async signIn(): Promise<void> {
    await this.run(async () => {
      // The token is only sent while the link is still valid (the server checks it again).
      const invitation = this.invite() ? this.invitation() : undefined;
      if (await this.session.signIn(this.email.trim(), this.password, invitation)) {
        this.password = '';
        this.mfa.set(true);
        setTimeout(() => this.codeInput()?.nativeElement.focus());
      } else {
        await this.enter();
      }
    });
  }

  protected async verify(): Promise<void> {
    await this.run(async () => {
      await this.session.verifyMfa(this.code.trim());
      await this.enter();
    });
  }

  private async enter(): Promise<void> {
    await this.router.navigateByUrl(safeReturnPath(this.returnUrl()));
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
