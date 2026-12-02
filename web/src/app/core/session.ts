import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { Api } from './api';
import type { ThemeChoice } from './theme';

export interface SessionUser {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string;
  initials: string;
  /** Profile picture (versioned avatar endpoint), or null to show the initials. */
  avatar_url?: string | null;
  role: 'guest' | 'member' | 'admin' | 'super_admin';
  admin: boolean;
  theme: ThemeChoice | null;
  locale: string | null;
  preview_features: boolean;
  /** Super admin who manages the other members' accounts (Familia). */
  family_manager?: boolean;
  /** Whether the Familia group appears in the accounts sidebar. */
  show_family_accounts?: boolean;
  /** Whether shared expenses show up (Ajustes · Preferencias); display only, the marks stay. */
  shared_expenses?: boolean;
  impersonated: boolean;
}

export interface SessionFamily {
  id: string;
  name: string | null;
  currency: string;
  locale: string | null;
  country: string | null;
  timezone: string | null;
  date_format: string | null;
}

export interface SessionState {
  authenticated: boolean;
  csrf_token: string;
  mfa_required?: boolean;
  /** Set right after signing in or up with an invitation link that joined its family. */
  joined_family?: boolean;
  user?: SessionUser;
  family?: SessionFamily;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The Relay session shared with the classic interface: one signed cookie, so
 * signing in or out on either one applies to both.
 */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly state = signal<SessionState | null>(null);
  private loading: Promise<void> | null = null;

  readonly user = computed(() => this.state()?.user ?? null);
  readonly family = computed(() => this.state()?.family ?? null);
  /** Shared expenses are shown (reports cards, forms, badges) unless the user turned them off. */
  readonly sharedExpenses = computed(() => this.state()?.user?.shared_expenses !== false);
  readonly isAuthenticated = computed(() => this.state()?.authenticated === true);
  readonly mfaRequired = computed(() => this.state()?.mfa_required === true);

  get csrfToken(): string | null {
    return this.state()?.csrf_token ?? null;
  }

  /** Loads the session once; it also provides the CSRF token needed to sign in. */
  ensureLoaded(): Promise<void> {
    this.loading ??= this.refresh().catch(() => {
      this.loading = null;
    });
    return this.loading;
  }

  async refresh(): Promise<void> {
    this.state.set(await this.api.get<SessionState>('/web_session'));
  }

  /**
   * Returns true when the password was right and an MFA code must follow. With an
   * invitation link's token, the user joins its family once signed in.
   */
  async signIn(email: string, password: string, invitation?: string): Promise<boolean> {
    await this.ensureLoaded();
    const body = invitation ? { email, password, invitation } : { email, password };
    const state = await this.api.post<SessionState>('/web_session', body);
    this.state.set(state);
    return state.mfa_required === true && !state.authenticated;
  }

  /** Takes the session state answered by sign-up or an accepted invitation. */
  adopt(state: SessionState): void {
    this.state.set(state);
    this.loading = Promise.resolve();
    this.api.invalidate();
  }

  async verifyMfa(code: string): Promise<void> {
    this.state.set(await this.api.post<SessionState>('/web_session/mfa', { code }));
  }

  async signOut(): Promise<void> {
    try {
      this.state.set(await this.api.delete<SessionState>('/web_session'));
    } finally {
      this.expire();
      await this.router.navigateByUrl('/login');
    }
  }

  /** Forget the identity locally; the next guard reloads the state. */
  expire(): void {
    const token = this.state()?.csrf_token ?? '';
    this.state.set({ authenticated: false, csrf_token: token });
    this.loading = null;
    this.api.invalidate();
  }
}

/** Rails checks writes made with the session cookie against its CSRF token. */
export const csrfInterceptor: HttpInterceptorFn = (req, next) => {
  const token = inject(Session).csrfToken;
  if (SAFE_METHODS.has(req.method) || !token || !req.url.startsWith('/api/')) return next(req);
  return next(req.clone({ setHeaders: { 'X-CSRF-Token': token } }));
};

/** A 401 on a data request means the session ended (here or in classic Relay). */
export const sessionExpiredInterceptor: HttpInterceptorFn = (req, next) => {
  const session = inject(Session);
  const router = inject(Router);
  return next(req).pipe(
    catchError((err: unknown) => {
      if (
        err instanceof HttpErrorResponse &&
        err.status === 401 &&
        !req.url.includes('/web_session') &&
        session.isAuthenticated()
      ) {
        session.expire();
        void router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
      }
      return throwError(() => err);
    }),
  );
};

export const authGuard: CanActivateFn = async (_route, state) => {
  const session = inject(Session);
  const router = inject(Router);
  await session.ensureLoaded();
  return session.isAuthenticated()
    ? true
    : router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/** Pages open to everyone (signed in or not) that still need the CSRF token. */
export const sessionLoadedGuard: CanActivateFn = async () => {
  await inject(Session).ensureLoaded();
  return true;
};

export const guestGuard: CanActivateFn = async () => {
  const session = inject(Session);
  const router = inject(Router);
  await session.ensureLoaded();
  return session.isAuthenticated() ? router.createUrlTree(['/']) : true;
};
