import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { Icon } from '../../shared/icon';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES, formatDateTime } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

export type UserRole = 'guest' | 'member' | 'admin' | 'super_admin';

export interface InstanceUser {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  active: boolean;
  you: boolean;
  family_id: string;
  auth: 'local' | 'sso' | 'local_and_sso';
  sso_providers: string[];
  local_password: boolean;
  last_login_at: string | null;
  sessions_count: number;
  last_super_admin: boolean;
  removable: boolean;
}

export interface InstanceFamily {
  id: string;
  name: string | null;
  current: boolean;
  accounts_count: number;
  entries_count: number;
  users: InstanceUser[];
  invitations: { id: string; email: string; role: string; expires_at: string }[];
}

export interface InstanceUsers {
  families: InstanceFamily[];
  all_families: { id: string; name: string }[];
  unused_families: { id: string; name: string }[];
  sso_identity_blocks: { id: string; label: string; provider: string; created_at: string }[];
}

interface Deletion {
  user: InstanceUser;
  confirmation: string;
  deletes_family: boolean;
  family_name: string | null;
  accounts_count: number;
  transactions_count: number;
}

type Pending = { kind: 'family'; id: string; name: string } | { kind: 'block'; id: string; label: string } | { kind: 'invitations'; family: InstanceFamily };

export const ROLE_LABELS: Record<UserRole, string> = {
  guest: 'Invitado',
  member: 'Miembro',
  admin: 'Administrador',
  super_admin: 'Superadministrador',
};

const AUTH_LABELS = { local: 'Contraseña', sso: 'SSO', local_and_sso: 'Contraseña y SSO' };

/** Instance users (classic /admin/users): every family, roles, passwords, moves and permanent removal. Super administrators only. */
@Component({
  selector: 'relay-settings-instance-users',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [FormsModule, Icon, ConfirmDialog, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      .tags { display: inline-flex; gap: 4px; flex-wrap: wrap; margin-left: 6px; vertical-align: 1px; }
      .edit { display: flex; flex-direction: column; gap: 12px; margin: 0 16px 14px 62px; padding: 14px; border-radius: 12px;
        background-color: var(--color-surface-inset); }
      @media (max-width: 640px) { .edit { margin-left: 16px; } }
      .invite { box-shadow: inset 3px 0 0 var(--color-orange-500); }
    `,
  ],
  template: `
    <relay-settings-head icon="users" tone="indigo" title="Usuarios" subtitle="Todos los usuarios de este servidor, agrupados por hogar.">
      <select class="select inline-select" aria-label="Filtrar por rol" [ngModel]="role()" (ngModelChange)="filter($event)">
        <option value="">Todos los roles</option>
        @for (option of roles; track option) {
          <option [value]="option">{{ roleLabel(option) }}</option>
        }
      </select>
    </relay-settings-head>
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="card:3 card:3 card:2" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }
    <relay-callout kind="info" icon="house">Para gestionar los miembros de tu propio hogar usa Hogar → Miembros; aquí se administra el servidor entero.</relay-callout>

    @if (data(); as current) {
      @for (family of current.families; track family.id) {
        <section class="card">
          <relay-card-head icon="house" [tone]="family.current ? 'orange' : 'gray'" [title]="family.name || 'Hogar sin nombre'"
            [subtitle]="family.users.length + ' usuarios · ' + family.accounts_count + ' cuentas · ' + family.entries_count + ' movimientos' + (family.current ? ' · tu hogar' : '')"
            [divided]="true">
            @if (family.invitations.length) {
              <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="pending.set({ kind: 'invitations', family })">Revocar invitaciones</button>
            }
          </relay-card-head>
          <div class="set-list">
            @for (user of family.users; track user.id) {
              <div class="set-row" [class.tone-green]="user.role === 'super_admin'" [class.tone-blue]="user.role !== 'super_admin'">
                <span class="set-icon"><relay-icon [name]="user.active ? 'user' : 'user-x'" /></span>
                <span class="set-text">
                  <strong>{{ user.display_name || user.email }}
                    <span class="tags">
                      @if (user.you) { <span class="tag-soft tone-indigo">Tú</span> }
                      <span class="tag-soft">{{ roleLabel(user.role) }}</span>
                      <span class="tag-soft tone-gray" [title]="user.sso_providers.join(', ')">{{ authLabel(user) }}</span>
                      @if (!user.active) { <span class="tag-soft tone-red">Desactivado</span> }
                    </span>
                  </strong>
                  <small>{{ user.email }} · último acceso {{ user.last_login_at ? dateTime(user.last_login_at) : 'nunca' }} · {{ user.sessions_count }} sesiones</small>
                </span>
                <span class="set-control">
                  <button type="button" class="button button--outline button--small" [attr.aria-expanded]="editing() === user.id" (click)="edit(user)">
                    {{ editing() === user.id ? 'Cerrar' : 'Gestionar' }}</button>
                </span>
              </div>
              @if (editing() === user.id) {
                <form class="edit motion-expand" animate.leave="motion-collapse" (ngSubmit)="save(user)">
                  <div class="fields">
                    <label class="form-field">
                      <span class="form-field__label">Rol</span>
                      <select class="form-field__input" name="role" [(ngModel)]="form.role" [disabled]="user.last_super_admin">
                        @for (option of roles; track option) {
                          <option [value]="option">{{ roleLabel(option) }}</option>
                        }
                      </select>
                      @if (user.last_super_admin) { <small class="warn">Es el último superadministrador: no puede cambiar de rol.</small> }
                    </label>
                    <label class="form-field">
                      <span class="form-field__label">Hogar</span>
                      <select class="form-field__input" name="family" [(ngModel)]="form.family_id">
                        <option value="">Mantener el actual</option>
                        <option value="new">Crear un hogar nuevo…</option>
                        @for (option of current.all_families; track option.id) {
                          @if (option.id !== user.family_id) { <option [value]="option.id">{{ option.name }}</option> }
                        }
                      </select>
                    </label>
                    @if (form.family_id === 'new') {
                      <label class="form-field">
                        <span class="form-field__label">Nombre del hogar nuevo</span>
                        <input class="form-field__input" name="new_family" [(ngModel)]="form.new_family_name" />
                      </label>
                      <label class="form-field">
                        <span class="form-field__label">Tipo</span>
                        <select class="form-field__input" name="moniker" [(ngModel)]="form.new_family_moniker">
                          <option value="Family">Familia</option>
                          <option value="Group">Grupo</option>
                        </select>
                      </label>
                    }
                    @if (user.local_password && !form.family_id) {
                      <label class="form-field wide">
                        <span class="form-field__label">Nueva contraseña</span>
                        <input class="form-field__input" type="password" name="password" autocomplete="new-password" placeholder="Déjala vacía para no cambiarla" [(ngModel)]="form.password" />
                        <small class="set-text"><span>Mínimo 8 caracteres con mayúsculas, minúsculas, un número y un símbolo.</span></small>
                      </label>
                    }
                  </div>
                  @if (form.family_id) {
                    <relay-callout kind="warning" icon="triangle-alert">Sus cuentas propias se mudan con el usuario y pierde las cuentas compartidas del hogar actual.</relay-callout>
                  }
                  @if (user.you) {
                    <relay-callout kind="warning" icon="triangle-alert">Estás cambiando tu propio usuario: podrías perder el acceso a esta página.</relay-callout>
                  }
                  <div class="actions">
                    @if (user.removable) {
                      <button type="button" class="button button--outline-danger" [disabled]="feedback.busy()" (click)="askRemoval(user)"><relay-icon name="trash-2" />Eliminar usuario</button>
                    }
                    <button type="submit" class="button button--primary" [disabled]="feedback.busy() || (form.family_id === 'new' && !form.new_family_name.trim())">
                      <relay-icon name="check" />Actualizar</button>
                  </div>
                </form>
              }
            }
            @for (invitation of family.invitations; track invitation.id) {
              <div class="set-row invite tone-orange">
                <span class="set-icon"><relay-icon name="mail" /></span>
                <span class="set-text"><strong>{{ invitation.email }} <span class="tag-soft">Invitación pendiente</span></strong>
                  <small>{{ roleLabel($any(invitation.role)) }} · caduca el {{ dateTime(invitation.expires_at) }}</small></span>
                <span class="set-control">
                  <button type="button" class="icon-button" [attr.aria-label]="'Revocar la invitación de ' + invitation.email" [disabled]="feedback.busy()"
                    (click)="revokeInvitation(invitation.id)"><relay-icon name="trash-2" /></button>
                </span>
              </div>
            }
          </div>
        </section>
      } @empty {
        <p class="empty">No se han encontrado usuarios.</p>
      }

      <section class="card">
        <relay-card-head icon="house" tone="gray" title="Hogares sin usuarios" [count]="current.unused_families.length" [divided]="true" />
        <div class="set-list">
          @for (family of current.unused_families; track family.id) {
            <div class="set-row tone-gray">
              <span class="set-icon"><relay-icon name="house" /></span>
              <span class="set-text"><strong>{{ family.name }}</strong><small>{{ family.id.slice(0, 8) }}</small></span>
              <span class="set-control">
                <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()" (click)="pending.set({ kind: 'family', id: family.id, name: family.name })">Eliminar</button>
              </span>
            </div>
          } @empty {
            <p class="empty" style="padding: 14px 16px">Todos los hogares tienen usuarios.</p>
          }
        </div>
      </section>

      @if (current.sso_identity_blocks.length) {
        <section class="card">
          <relay-card-head icon="shield-off" tone="red" title="Identidades SSO bloqueadas" subtitle="Identidades de usuarios eliminados: no pueden volver a entrar ni crear una cuenta hasta que las permitas."
            [count]="current.sso_identity_blocks.length" [divided]="true" />
          <div class="set-list">
            @for (block of current.sso_identity_blocks; track block.id) {
              <div class="set-row tone-red">
                <span class="set-icon"><relay-icon name="shield-off" /></span>
                <span class="set-text"><strong>{{ block.label }}</strong><small>{{ block.provider }} · desde el {{ dateTime(block.created_at) }}</small></span>
                <span class="set-control">
                  <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="pending.set({ kind: 'block', id: block.id, label: block.label })">Permitir de nuevo</button>
                </span>
              </div>
            }
          </div>
        </section>
      }
    }

    @if (removal(); as target) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" [title]="'¿Eliminar a ' + target.user.email + '?'" action="Eliminar" [busy]="feedback.busy()" [phrase]="target.confirmation"
        [body]="removalBody(target)" (confirmed)="remove(target)" (cancelled)="removal.set(null)" />
    }
    @if (pending(); as item) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" [title]="pendingTitle(item)" [action]="item.kind === 'block' ? 'Permitir' : item.kind === 'family' ? 'Eliminar' : 'Revocar'" [busy]="feedback.busy()"
        [body]="pendingBody(item)" (confirmed)="confirmPending(item)" (cancelled)="pending.set(null)" />
    }
  `,
})
export class InstanceUsersSection {
  private readonly api = inject(Api);
  protected readonly feedback = new Feedback();
  protected readonly data = signal<InstanceUsers | null>(null);
  protected readonly role = signal('');
  protected readonly editing = signal<string | null>(null);
  protected readonly removal = signal<Deletion | null>(null);
  protected readonly pending = signal<Pending | null>(null);
  protected readonly roles: UserRole[] = ['guest', 'member', 'admin', 'super_admin'];
  protected readonly dateTime = formatDateTime;
  protected form = { role: 'member' as UserRole, family_id: '', new_family_name: '', new_family_moniker: 'Family', password: '' };

  constructor() {
    void this.feedback.load(() => this.load());
  }

  protected roleLabel(role: UserRole): string {
    return ROLE_LABELS[role] ?? role;
  }

  protected authLabel(user: InstanceUser): string {
    return AUTH_LABELS[user.auth];
  }

  protected async filter(role: string): Promise<void> {
    this.role.set(role);
    await this.feedback.run(null, () => this.load());
  }

  protected edit(user: InstanceUser): void {
    if (this.editing() === user.id) {
      this.editing.set(null);
      return;
    }
    this.form = { role: user.role, family_id: '', new_family_name: '', new_family_moniker: 'Family', password: '' };
    this.editing.set(user.id);
  }

  protected async save(user: InstanceUser): Promise<void> {
    const changes: Record<string, string> = {};
    if (this.form.role !== user.role) changes['role'] = this.form.role;
    if (this.form.family_id === 'new') {
      changes['family_id'] = 'new';
      changes['new_family_name'] = this.form.new_family_name.trim();
      changes['new_family_moniker'] = this.form.new_family_moniker;
      changes['role'] = this.form.role;
    } else if (this.form.family_id) {
      changes['family_id'] = this.form.family_id;
      changes['role'] = this.form.role;
    } else if (this.form.password) {
      changes['password'] = this.form.password;
    }
    if (!Object.keys(changes).length) {
      this.editing.set(null);
      return;
    }
    const ok = await this.feedback.run(changes['family_id'] ? 'Usuario movido de hogar' : 'Usuario actualizado', async () => {
      await this.api.patch(`/instance_users/${user.id}`, { user: changes });
      await this.load();
    });
    this.form.password = '';
    if (ok) this.editing.set(null);
  }

  protected async askRemoval(user: InstanceUser): Promise<void> {
    await this.feedback.run(null, async () => {
      const preview = await this.api.get<Omit<Deletion, 'user'>>(`/instance_users/${user.id}/deletion`);
      this.removal.set({ ...preview, user });
    });
  }

  protected removalBody(target: Deletion): string {
    const base = 'Se revoca su acceso de inmediato y sus datos se eliminan en segundo plano.';
    if (!target.deletes_family) return `${base} Sus cuentas propias pasan a otro miembro del hogar.`;
    return `${base} Es el único miembro de «${target.family_name || 'su hogar'}»: se borrará el hogar con ${target.accounts_count} cuentas y ${target.transactions_count} movimientos.`;
  }

  protected async remove(target: Deletion): Promise<void> {
    const ok = await this.feedback.run('Usuario eliminado', async () => {
      await this.api.delete(`/instance_users/${target.user.id}?confirmation_text=${encodeURIComponent(target.confirmation)}`);
      await this.load();
    });
    if (ok) {
      this.removal.set(null);
      this.editing.set(null);
    }
  }

  protected async revokeInvitation(id: string): Promise<void> {
    await this.feedback.run('Invitación revocada', async () => {
      await this.api.delete(`/instance_users/invitations/${id}`);
      await this.load();
    });
  }

  protected pendingTitle(item: Pending): string {
    if (item.kind === 'family') return `¿Eliminar el hogar «${item.name}»?`;
    if (item.kind === 'block') return '¿Permitir de nuevo la identidad?';
    return '¿Revocar las invitaciones pendientes?';
  }

  protected pendingBody(item: Pending): string {
    if (item.kind === 'family') return 'El hogar no tiene usuarios; se borrará con todos sus datos.';
    if (item.kind === 'block') return `${item.label} podrá volver a entrar con SSO y crear una cuenta.`;
    return `Las ${item.family.invitations.length} invitaciones de «${item.family.name || 'este hogar'}» dejarán de servir.`;
  }

  protected async confirmPending(item: Pending): Promise<void> {
    const path =
      item.kind === 'family' ? `/instance_users/families/${item.id}` : item.kind === 'block' ? `/instance_users/sso_identity_blocks/${item.id}` : `/instance_users/families/${item.family.id}/invitations`;
    const ok = await this.feedback.run(item.kind === 'block' ? 'Identidad permitida' : item.kind === 'family' ? 'Hogar eliminado' : 'Invitaciones revocadas', async () => {
      await this.api.delete(path);
      await this.load();
    });
    if (ok) this.pending.set(null);
  }

  private async load(): Promise<void> {
    this.data.set(await this.api.get<InstanceUsers>('/instance_users', { role: this.role() }));
  }
}
