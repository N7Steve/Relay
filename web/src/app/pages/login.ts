import { Component, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { Session } from '../core/session';

@Component({
  selector: 'relay-login',
  imports: [FormsModule],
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
export class LoginPage {
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  readonly returnUrl = input<string>();
  private readonly codeInput = viewChild<ElementRef<HTMLInputElement>>('codeInput');

  protected email = '';
  protected password = '';
  protected code = '';
  protected readonly mfa = signal(this.session.mfaRequired());
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly classicLogin = classicUrl('/sessions/new');

  protected async signIn(): Promise<void> {
    await this.run(async () => {
      if (await this.session.signIn(this.email.trim(), this.password)) {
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
    const target = this.returnUrl();
    await this.router.navigateByUrl(target?.startsWith('/') && !target.startsWith('//') ? target : '/');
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
