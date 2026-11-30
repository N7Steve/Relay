import { Component, type OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api';
import { Session } from '../../core/session';
import { type Member, SettingsApi } from '../../core/settings';
import { Icon } from '../../shared/icon';
import { type AccountShare, SHARE_LABELS, SettingsAdminApi, type SharePermission } from '../settings/admin-api';
import { CatalogDialog } from '../settings/catalog-dialog';
import { Feedback } from '../settings/shared';
import { Callout } from '../settings/ui';

export interface ShareTarget {
  id: string;
  name: string;
  /** Owner's user id; null or the current user's id means the viewer owns it. */
  owner_id: string | null;
  owner_name?: string | null;
  /** The viewer's own share when someone else owns it. */
  my_share?: { permission: SharePermission; include_in_finances: boolean } | null;
}

export function memberName(member: Pick<Member, 'first_name' | 'last_name'>): string {
  return [member.first_name, member.last_name].filter(Boolean).join(' ') || 'Sin nombre';
}

export function memberInitials(member: Pick<Member, 'first_name' | 'last_name'>): string {
  return `${member.first_name?.[0] ?? ''}${member.last_name?.[0] ?? ''}`.toUpperCase() || '?';
}

/**
 * Account sharing (classic account_sharings#show): the owner chooses each
 * member's access; someone it is shared with decides whether it counts in
 * their finances. Changes save at once.
 */
@Component({
  selector: 'relay-account-share',
  imports: [FormsModule, Icon, CatalogDialog, Callout],
  styles: `
    .share-list { display: flex; flex-direction: column; gap: 10px; }
    .share-row { display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(150px, auto); align-items: center; gap: 10px; }
    .share-avatar { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 999px; font-size: 11px; font-weight: var(--font-weight-semibold);
      color: var(--color-white); background-image: linear-gradient(135deg, var(--color-blue-500), var(--color-violet-500)); }
    .share-name { font-size: 14px; }
    .hint { font-size: 12.5px; color: var(--text-secondary); }
    .select { width: auto; min-width: 140px; padding: 5px 8px; font-size: 13px; }
    .switch-line { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .switch-line strong { display: block; font-size: 14px; font-weight: var(--font-weight-medium); }
    .switch { position: relative; flex-shrink: 0; width: 38px; height: 22px; border: 0; border-radius: 999px; padding: 0;
      background-color: var(--color-gray-300); cursor: pointer; transition: background-color 150ms ease; }
    .switch::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 999px;
      background-color: var(--color-white); box-shadow: var(--shadow-xs); transition: transform 150ms ease; }
    .switch[aria-checked='true'] { background-color: var(--color-success); }
    .switch[aria-checked='true']::after { transform: translateX(16px); }
    .switch:disabled { opacity: 0.5; cursor: not-allowed; }
  `,
  template: `
    <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Compartir con el hogar" icon="users" tone="var(--color-blue-500)" (closed)="closed.emit()">
      @if (feedback.error(); as message) {
        <relay-callout kind="danger">{{ message }}</relay-callout>
      }
      @if (feedback.notice(); as message) {
        <relay-callout kind="success">{{ message }}</relay-callout>
      }
      <section class="txd-card">
        <h3 class="txd-card-title"><relay-icon name="wallet" />{{ account().name }}</h3>
        @if (owner()) {
          <p class="hint">Elige qué puede hacer cada miembro con esta cuenta. Los cambios se guardan al momento.</p>
          <div class="share-list">
            @if (shares(); as list) {
              @for (member of others(); track member.id) {
                <div class="share-row">
                  <span class="share-avatar" aria-hidden="true">{{ initials(member) }}</span>
                  <span class="share-name">{{ name(member) }}</span>
                  <select class="form-field__input select" [attr.aria-label]="'Acceso de ' + name(member)" [disabled]="feedback.busy()"
                    [ngModel]="shareFor(list, member.id)" (ngModelChange)="share(member, $event)">
                    <option value="">Sin acceso</option>
                    @for (option of shareOptions; track option.value) {
                      <option [value]="option.value">{{ option.label }}</option>
                    }
                  </select>
                </div>
              } @empty {
                <p class="hint">No hay más miembros en el hogar.</p>
              }
            } @else {
              @for (row of [1, 2]; track row) {
                <p class="skeleton skeleton-row">&nbsp;</p>
              }
            }
          </div>
        } @else {
          @let mine = account().my_share;
          <p class="hint">
            {{ account().owner_name ? 'Cuenta de ' + account().owner_name : 'Cuenta compartida contigo' }}{{ mine ? ' · ' + label(mine.permission) : '' }}
          </p>
          @if (mine) {
            <div class="switch-line">
              <span><strong>Incluir en mis finanzas</strong>
                <small class="hint">Cuenta en tu patrimonio, informes y presupuestos.</small></span>
              <button type="button" class="switch" role="switch" aria-label="Incluir en mis finanzas" [disabled]="feedback.busy()"
                [attr.aria-checked]="included()" (click)="setIncluded(!included())"></button>
            </div>
          }
        }
      </section>
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Hecho</button>
    </relay-catalog-dialog>
  `,
})
export class AccountShareDialog implements OnInit {
  private readonly admin = inject(SettingsAdminApi);
  private readonly settings = inject(SettingsApi);
  private readonly session = inject(Session);
  readonly account = input.required<ShareTarget>();
  /** Something changed (a share or the finance inclusion). */
  readonly changed = output<void>();
  readonly closed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly shares = signal<AccountShare[] | null>(null);
  private readonly members = signal<Member[]>([]);
  private readonly inclusion = signal<boolean | null>(null);
  protected readonly shareOptions = (Object.keys(SHARE_LABELS) as SharePermission[]).map((value) => ({ value, label: SHARE_LABELS[value] }));
  protected readonly name = memberName;
  protected readonly initials = memberInitials;
  protected readonly owner = computed(() => {
    const ownerId = this.account().owner_id;
    return !ownerId || ownerId === this.session.user()?.id;
  });
  protected readonly others = computed(() => this.members().filter((member) => member.id !== this.session.user()?.id && member.active));
  protected readonly included = computed(() => this.inclusion() ?? this.account().my_share?.include_in_finances ?? true);

  ngOnInit(): void {
    if (!this.owner()) return;
    void this.settings.members().then((members) => this.members.set(members)).catch(() => undefined);
    void this.loadShares();
  }

  protected label(permission: SharePermission): string {
    return SHARE_LABELS[permission] ?? permission;
  }

  protected shareFor(list: AccountShare[], userId: string): string {
    return list.find((share) => share.user_id === userId)?.permission ?? '';
  }

  protected async share(member: Member, permission: '' | SharePermission): Promise<void> {
    const message = permission ? `${memberName(member)}: ${SHARE_LABELS[permission].toLowerCase()}` : `${memberName(member)} ya no tiene acceso`;
    const ok = await this.feedback.run(message, async () => {
      await this.admin.updateAccountShare(this.account().id, member.id, permission || null);
    });
    await this.loadShares();
    if (ok) this.changed.emit();
  }

  protected async setIncluded(included: boolean): Promise<void> {
    const ok = await this.feedback.run(included ? 'Cuenta incluida en tus finanzas' : 'Cuenta excluida de tus finanzas', async () => {
      await this.admin.setFinanceInclusion(this.account().id, included);
      this.inclusion.set(included);
    });
    if (ok) this.changed.emit();
  }

  private async loadShares(): Promise<void> {
    try {
      this.shares.set(await this.admin.accountShares(this.account().id));
    } catch (err) {
      this.shares.set([]);
      this.feedback.error.set(errorMessage(err));
    }
  }
}
