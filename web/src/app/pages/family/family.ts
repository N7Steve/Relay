import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { FAMILY_ROLE_LABELS, Family, type FamilyAccounts, familyGroups } from '../../core/family';
import type { Account } from '../../core/finance';
import { formatMoney } from '../../core/format';
import { Session } from '../../core/session';
import { AccountLogo } from '../../shared/account-logo';
import { Icon } from '../../shared/icon';
import { Sparkline } from '../../shared/sparkline';

/** Classic /family_accounts: a family manager's view of the other members' accounts. */
@Component({
  selector: 'relay-family',
  imports: [RouterLink, Icon, AccountLogo, Sparkline],
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    .visibility { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
    .visibility p { font-size: 14px; }
    .visibility strong { font-weight: var(--font-weight-medium); }
    .member-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .member-head h2 { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 16px; font-weight: var(--font-weight-medium); }
    .member-head .icon { flex-shrink: 0; color: var(--text-secondary); }
    .accounts { display: flex; flex-direction: column; gap: 2px; margin: 0 -8px; }
    .skeleton-card { height: 112px; }
  `,
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Cuentas de la familia</p>
        <h1>Familia</h1>
        <p class="muted">Consulta y gestiona las cuentas del resto de tu familia sin mezclarlas con las tuyas.</p>
      </div>
    </header>

    @if (!manager()) {
      <section class="card empty-state">
        <span class="empty-icon"><relay-icon name="users" /></span>
        <h2>Solo los superadministradores gestionan las cuentas de la familia</h2>
      </section>
    } @else {
      <section class="card">
        <div class="visibility">
          <div>
            <p><strong id="family-visibility-label">Mostrar cuentas de familia</strong></p>
            <p class="muted">Muestra el grupo Familia en la barra lateral de cuentas.</p>
          </div>
          <input type="checkbox" class="txd-switch" aria-labelledby="family-visibility-label" [checked]="visible()"
            [disabled]="data() === null || saving()" (change)="setVisible($any($event.target).checked)" />
        </div>
      </section>

      <p class="alert alert--info"><relay-icon name="info" />Estas cuentas no cuentan en tus finanzas. Quedan fuera de tu patrimonio, informes,
        presupuestos, agenda y listado de movimientos. Puedes abrirlas y editarlas igual que las tuyas, también por MCP.</p>

      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }

      @if (data(); as family) {
        @for (group of groups(); track group.key) {
          <section class="card" data-testid="family-member">
            <header class="member-head">
              <h2><relay-icon name="user" /><span class="truncate">{{ group.name }}</span></h2>
              @if (group.role) {
                <span class="badge">{{ roleLabel(group.role) }}</span>
              }
            </header>
            @if (group.accounts.length) {
              <div class="accounts">
                @for (account of group.accounts; track account.id) {
                  <a class="side-account" [routerLink]="['/accounts', account.id]">
                    <relay-account-logo [account]="account" />
                    <span class="side-account-main">
                      <span class="side-account-name">
                        <strong>{{ account.name }}</strong>
                        @if (account.shared || account.household) {
                          <relay-icon name="users" class="tiny-icon" title="Compartida" />
                        }
                      </span>
                      <span class="side-account-sub"><span class="truncate">{{ account.subtype_label || account.account_type }}</span></span>
                    </span>
                    <span class="side-account-figures">
                      <strong class="privacy-sensitive">{{ money(account) }}</strong>
                      @if (account.sparkline?.percent !== null && account.sparkline?.percent !== undefined) {
                        <span class="side-trend" [attr.data-tone]="account.sparkline!.tone">
                          <relay-sparkline [points]="account.sparkline!.points" />
                          <span>{{ percent(account.sparkline!.percent!) }}</span>
                        </span>
                      }
                    </span>
                  </a>
                }
              </div>
            } @else {
              <p class="muted small">No tiene cuentas propias.</p>
            }
          </section>
        } @empty {
          <section class="card"><p class="muted">No hay otros miembros en la familia.</p></section>
        }
      } @else if (!error()) {
        @for (row of [1, 2]; track row) {
          <p class="card skeleton skeleton-card"></p>
        }
      }
    }
  `,
})
export class FamilyPage {
  private readonly family = inject(Family);
  private readonly session = inject(Session);
  protected readonly data = signal<FamilyAccounts | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly manager = computed(() => this.session.user()?.family_manager === true);
  protected readonly visible = computed(() => this.data()?.show_family_accounts ?? this.session.user()?.show_family_accounts !== false);
  protected readonly groups = computed(() => {
    const data = this.data();
    return data ? familyGroups(data) : [];
  });

  constructor() {
    if (this.manager()) void this.load();
  }

  protected roleLabel(role: keyof typeof FAMILY_ROLE_LABELS): string {
    return FAMILY_ROLE_LABELS[role];
  }

  protected money(account: Account): string {
    return formatMoney(account.balance_cents, account.currency);
  }

  /** Classic sidebar format: one decimal, no plus sign. */
  protected percent(value: number): string {
    return `${value.toFixed(1)}%`;
  }

  protected async setVisible(visible: boolean): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      this.data.set(await this.family.setSidebarVisible(visible));
      // The sidebar reads the preference from the session.
      await this.session.refresh();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  private async load(): Promise<void> {
    try {
      this.data.set(await this.family.load());
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
