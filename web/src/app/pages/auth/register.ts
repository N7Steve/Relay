import { Component, type OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { Icon } from '../../shared/icon';
import { AuthApi, INVITED_ROLE_LABELS, type SignupPolicy } from './auth-api';
import { AUTH_STYLES, PasswordField } from './auth-ui';
import { meetsPasswordRules } from './password-rules';

/**
 * Sign-up (classic /registration/new): the instance's policy decides whether
 * it is open and whether an invite code is needed; an invitation link fixes
 * the email and joins its family.
 */
@Component({
  selector: 'relay-register',
  imports: [FormsModule, RouterLink, Icon, PasswordField],
  styles: [AUTH_STYLES],
  template: `
    <main class="auth">
      <section class="auth-card">
        <header class="auth-header">
          <img src="relay-logo.png" alt="" width="48" height="48" />
          <h1>{{ title() }}</h1>
          <p>{{ subtitle() }}</p>
        </header>

        @if (loading()) {
          <p class="auth-footnote" role="status">Cargando…</p>
        } @else if (loadError()) {
          <p class="form-error" role="alert">{{ loadError() }}</p>
        } @else if (policy(); as current) {
          @if (!current.signup_open) {
            <p class="form-error" role="alert">El registro de cuentas está cerrado en esta instancia de Relay.</p>
          } @else {
            @if (current.invitation; as invite) {
              <div class="invite-banner">
                <relay-icon name="user-plus" />
                <span>
                  <strong>{{ invite.inviter_name }}</strong> te invita a unirte a
                  <strong>{{ invite.family_name || 'su hogar' }}</strong> como {{ roleLabel(invite.role) }}.
                </span>
              </div>
            }
            <form class="stack" (ngSubmit)="submit()">
              <div class="field-row">
                <label class="field">
                  <span>Nombre</span>
                  <input name="first_name" autocomplete="given-name" [(ngModel)]="firstName" />
                </label>
                <label class="field">
                  <span>Apellidos</span>
                  <input name="last_name" autocomplete="family-name" [(ngModel)]="lastName" />
                </label>
              </div>
              <label class="field">
                <span>Correo electrónico</span>
                <input
                  name="email"
                  type="email"
                  autocomplete="email"
                  required
                  [disabled]="!!current.invitation"
                  [(ngModel)]="email"
                />
              </label>
              @if (current.invite_code_required) {
                <label class="field">
                  <span>Código de invitación <small>· te lo da quien administra Relay</small></span>
                  <input name="invite_code" autocomplete="off" required [(ngModel)]="inviteCode" />
                </label>
              }
              <relay-password-field [(value)]="password" [rules]="true" />
              @if (error()) {
                <p class="form-error" role="alert">{{ error() }}</p>
              }
              <button class="button button--primary button--block" type="submit" [disabled]="busy() || !canSubmit()">
                {{ busy() ? 'Creando cuenta…' : 'Crear cuenta' }}
              </button>
            </form>
          }
        }

        <p class="auth-footnote">
          ¿Ya tienes cuenta? <a [routerLink]="['/login']" [queryParams]="invitation() ? { invitation: invitation() } : {}">Entra en Relay</a>
        </p>
      </section>
    </main>
  `,
})
export class RegisterPage implements OnInit {
  private readonly auth = inject(AuthApi);
  private readonly router = inject(Router);
  /** Token of an invitation link (?invitation=…). */
  readonly invitation = input<string>();
  /** Invite code shared by an administrator (?invite=…, as in classic). */
  readonly invite = input<string>();

  protected readonly policy = signal<SignupPolicy | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly password = signal('');
  protected firstName = '';
  protected lastName = '';
  protected email = '';
  protected inviteCode = '';

  protected readonly title = computed(() => {
    const invite = this.policy()?.invitation;
    if (invite) return `Únete a ${invite.family_name || 'Relay'}`;
    return this.policy()?.first_user ? 'Bienvenido a Relay' : 'Crear una cuenta';
  });
  protected readonly subtitle = computed(() =>
    this.policy()?.first_user
      ? 'Eres la primera persona en esta instancia: tu cuenta la administrará.'
      : 'Con la misma cuenta entras en Relay web y en Relay clásico.',
  );

  ngOnInit(): void {
    void this.load();
  }

  protected roleLabel(role: keyof typeof INVITED_ROLE_LABELS): string {
    return INVITED_ROLE_LABELS[role] ?? role;
  }

  protected canSubmit(): boolean {
    const current = this.policy();
    if (!current) return false;
    const hasEmail = !!current.invitation || !!this.email.trim();
    const hasCode = !current.invite_code_required || !!this.inviteCode.trim();
    return hasEmail && hasCode && meetsPasswordRules(this.password());
  }

  protected async submit(): Promise<void> {
    const current = this.policy();
    if (!current || !this.canSubmit()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.auth.register({
        email: current.invitation?.email ?? this.email.trim(),
        password: this.password(),
        first_name: this.firstName.trim() || undefined,
        last_name: this.lastName.trim() || undefined,
        invite_code: current.invite_code_required ? this.inviteCode.trim() : undefined,
        invitation: current.invitation ? this.invitation() : undefined,
      });
      await this.router.navigateByUrl('/');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private async load(): Promise<void> {
    try {
      const policy = await this.auth.signupPolicy(this.invitation());
      this.policy.set(policy);
      if (policy.invitation) this.email = policy.invitation.email;
      this.inviteCode = this.invite() ?? '';
      if (this.invitation() && !policy.invitation) {
        this.loadError.set('La invitación no existe, ya se usó o ha caducado. Pide a quien te invitó un enlace nuevo.');
      }
    } catch (err) {
      this.loadError.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
