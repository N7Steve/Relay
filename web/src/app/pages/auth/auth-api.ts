import { Injectable, inject } from '@angular/core';
import { Api } from '../../core/api';
import { Session, type SessionState } from '../../core/session';

export type InvitedRole = 'admin' | 'member' | 'guest';

/** What an invitation link shows before signing up or in (classic invitations/accept). */
export interface InvitationSummary {
  email: string;
  role: InvitedRole;
  family_name: string | null;
  moniker?: 'Family' | 'Group';
  inviter_name: string;
  expires_at: string;
  signup_open?: boolean;
}

/** The instance's sign-up policy (classic RegistrationsController). */
export interface SignupPolicy {
  signup_open: boolean;
  invite_code_required: boolean;
  first_user: boolean;
  invitation: InvitationSummary | null;
}

export interface SignupForm {
  email: string;
  password: string;
  first_name?: string;
  last_name?: string;
  invite_code?: string;
  invitation?: string;
}

export interface PasswordResetStatus {
  enabled: boolean;
  token_valid?: boolean;
}

export const INVITED_ROLE_LABELS: Record<InvitedRole, string> = {
  admin: 'administrador',
  member: 'miembro',
  guest: 'invitado',
};

/**
 * Browser flows outside the app shell: sign-up, password reset and invitation
 * links. Writes need the session's CSRF token, so each one loads the session first.
 */
@Injectable({ providedIn: 'root' })
export class AuthApi {
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  signupPolicy(invitation?: string | null): Promise<SignupPolicy> {
    return this.api.get<SignupPolicy>('/web_registration', { invitation });
  }

  /** Creates the account and signs it in (same session cookie as classic Relay). */
  async register(form: SignupForm): Promise<SessionState> {
    await this.session.ensureLoaded();
    const state = await this.api.post<SessionState>('/web_registration', form);
    this.session.adopt(state);
    return state;
  }

  passwordReset(token?: string | null): Promise<PasswordResetStatus> {
    return this.api.get<PasswordResetStatus>('/web_password_reset', { token });
  }

  async requestPasswordReset(email: string): Promise<void> {
    await this.session.ensureLoaded();
    await this.api.post('/web_password_reset', { email });
  }

  async resetPassword(token: string, password: string, passwordConfirmation: string): Promise<void> {
    await this.session.ensureLoaded();
    await this.api.patch('/web_password_reset', { token, password, password_confirmation: passwordConfirmation });
  }

  invitation(token: string): Promise<InvitationSummary> {
    return this.api.get<InvitationSummary>(`/web_invitations/${encodeURIComponent(token)}`);
  }

  /** Joins the invitation's family as the signed-in person. */
  async acceptInvitation(token: string): Promise<SessionState> {
    const state = await this.api.post<SessionState>(`/web_invitations/${encodeURIComponent(token)}/accept`);
    this.session.adopt(state);
    return state;
  }
}
