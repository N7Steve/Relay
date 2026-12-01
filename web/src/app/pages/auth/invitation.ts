import { Component, type OnInit, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { Session } from '../../core/session';
import { Icon } from '../../shared/icon';
import { AuthApi, INVITED_ROLE_LABELS, type InvitationSummary } from './auth-api';
import { AUTH_STYLES } from './auth-ui';

/**
 * Landing of an invitation link (classic /invitations/:token/accept): create
 * an account or sign in to join. Someone already signed in with the invited
 * email joins at once; with another account, they are told to sign out first.
 */
@Component({
  selector: 'relay-invitation',
  imports: [RouterLink, Icon],
  styles: [AUTH_STYLES],
  template: `
    <main class="auth">
      <section class="auth-card">
        <header class="auth-header">
          <img src="relay-logo.png" alt="" width="48" height="48" />
          <h1>{{ invitation() ? 'Únete a ' + (invitation()?.family_name || 'Relay') : 'Invitación' }}</h1>
          @if (invitation(); as invite) {
            <p>
              {{ invite.inviter_name }} te invita como {{ roleLabel(invite.role) }}.
              La invitación es para <strong>{{ invite.email }}</strong>.
            </p>
          }
        </header>

        @if (loading()) {
          <p class="auth-footnote" role="status">Cargando la invitación…</p>
        } @else if (!invitation()) {
          <p class="form-error" role="alert">{{ error() || 'La invitación no existe, ya se usó o ha caducado. Pide a quien te invitó un enlace nuevo.' }}</p>
          <a class="button button--secondary button--block" routerLink="/">Ir a Relay</a>
        } @else if (invitation(); as invite) {
          @if (session.isAuthenticated()) {
            @if (sameEmail()) {
              <div class="invite-banner">
                <relay-icon name="user-plus" />
                <span>Al aceptar pasarás a formar parte de <strong>{{ invite.family_name || 'este hogar' }}</strong> con tu cuenta actual.</span>
              </div>
              @if (error()) {
                <p class="form-error" role="alert">{{ error() }}</p>
              }
              <button type="button" class="button button--primary button--block" [disabled]="busy()" (click)="accept()">
                {{ busy() ? 'Uniéndote…' : 'Aceptar la invitación' }}
              </button>
            } @else {
              <p class="form-error" role="alert">
                Has entrado como {{ session.user()?.email }}, pero la invitación es para {{ invite.email }}.
                Sal de Relay y vuelve a abrir el enlace con la cuenta correcta.
              </p>
              <button type="button" class="button button--secondary button--block" [disabled]="busy()" (click)="signOut()">Salir de Relay</button>
            }
          } @else {
            <div class="choices">
              @if (invite.signup_open !== false) {
                <a class="button button--primary button--block" routerLink="/registration/new" [queryParams]="{ invitation: token() }">
                  <relay-icon name="user-plus" />Crear una cuenta
                </a>
              }
              <a class="button button--secondary button--block" routerLink="/login" [queryParams]="{ invitation: token() }">
                <relay-icon name="log-in" />Ya tengo cuenta: entrar
              </a>
            </div>
            <p class="auth-footnote">Caduca el {{ expires() }}.</p>
          }
        }
      </section>
    </main>
  `,
})
export class InvitationPage implements OnInit {
  private readonly auth = inject(AuthApi);
  private readonly router = inject(Router);
  protected readonly session = inject(Session);
  readonly token = input.required<string>();
  protected readonly invitation = signal<InvitationSummary | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly sameEmail = computed(
    () => (this.session.user()?.email ?? '').trim().toLowerCase() === (this.invitation()?.email ?? '').trim().toLowerCase(),
  );
  protected readonly expires = computed(() => {
    const value = this.invitation()?.expires_at;
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime())
      ? new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(date)
      : '—';
  });

  ngOnInit(): void {
    void this.load();
  }

  protected roleLabel(role: keyof typeof INVITED_ROLE_LABELS): string {
    return INVITED_ROLE_LABELS[role] ?? role;
  }

  protected async accept(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.auth.acceptInvitation(this.token());
      await this.router.navigateByUrl('/');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async signOut(): Promise<void> {
    this.busy.set(true);
    try {
      await this.session.signOut();
      // Back to signing in, still carrying the invitation.
      await this.router.navigate(['/login'], { queryParams: { invitation: this.token() } });
    } finally {
      this.busy.set(false);
    }
  }

  private async load(): Promise<void> {
    try {
      this.invitation.set(await this.auth.invitation(this.token()));
    } catch (err) {
      // 404 means unknown, used or expired: the template explains it.
      if ((err as { status?: number })?.status !== 404) this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
