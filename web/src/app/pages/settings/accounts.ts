import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { classicUrl } from '../../core/classic';
import { ACCOUNT_TYPE_LABELS, ACCOUNT_TYPE_STYLE, type Account, Finance } from '../../core/finance';
import { formatMoney, minorUnits } from '../../core/format';
import { toCents } from '../../core/planning';
import { Session } from '../../core/session';
import { Icon } from '../../shared/icon';
import { AccountFormDialog } from '../accounts/account-form';
import { AccountShareDialog, type ShareTarget } from '../accounts/share-dialog';
import { type ManagedAccount, SettingsAdminApi } from './admin-api';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES } from './shared';
import { LOCAL_STYLES } from './system-styles';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

/** list_accounts type (Rails class) to the Relay web account type key. */
const TYPE_KEYS: Record<string, string> = {
  Depository: 'depository',
  Investment: 'investment',
  Crypto: 'crypto',
  Property: 'property',
  Vehicle: 'vehicle',
  OtherAsset: 'other_asset',
  CreditCard: 'credit_card',
  Loan: 'loan',
  OtherLiability: 'other_liability',
};

/** Accounts: create, activate, archive, finances, default, sharing with members, recalculate and delete. */
@Component({
  selector: 'relay-settings-accounts',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, RouterLink, ConfirmDialog, AccountFormDialog, AccountShareDialog, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    LOCAL_STYLES,
    `
      .summary-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
      @media (max-width: 900px) { .summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .sum-tile { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 14px 16px; border: 0; border-radius: 14px; text-align: left;
        color: var(--text-primary); background-color: var(--color-container); box-shadow: var(--shadow-border-xs); font: inherit; }
      button.sum-tile { cursor: pointer; transition: box-shadow 120ms ease, background-color 120ms ease; }
      button.sum-tile:hover { box-shadow: var(--shadow-border-sm); }
      .sum-tile.active { background-color: color-mix(in oklab, var(--tone) 8%, var(--color-container)); box-shadow: inset 0 0 0 1.5px var(--tone); }
      .sum-icon { display: grid; place-items: center; width: 30px; height: 30px; margin-bottom: 6px; border-radius: 9px; font-size: 15px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 13%, transparent); }
      .sum-value { font-size: 24px; font-weight: var(--font-weight-semibold); line-height: 1.1; font-variant-numeric: tabular-nums; }
      .sum-label { font-size: 11.5px; font-weight: var(--font-weight-medium); letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-secondary); }
      .wide-select { min-width: 240px; }
      .account-group { gap: 0; }
      .account-group .set-list { margin-top: 0; }
      .acc { border-top: 1px solid var(--border-primary); }
      .acc:first-child { border-top: 0; }
      .acc-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto auto; align-items: center; gap: 14px; padding: 12px 16px; }
      .acc-logo { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px; font-size: 15px; font-weight: var(--font-weight-semibold);
        text-transform: uppercase; color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent);
        box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 22%, transparent); }
      .acc-logo--img { overflow: hidden; background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
      .acc-logo img { width: 100%; height: 100%; object-fit: cover; }
      .acc-main { display: flex; flex-direction: column; min-width: 0; color: inherit; text-decoration: none; }
      .acc-main strong { overflow: hidden; font-size: 14.5px; font-weight: var(--font-weight-medium); text-overflow: ellipsis; white-space: nowrap; }
      .acc-main:hover strong { text-decoration: underline; }
      .acc-main small { font-size: 12.5px; color: var(--text-secondary); }
      .acc-chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
      .acc-chips relay-icon { font-size: 11px; }
      .acc-balance { min-width: 110px; font-size: 15px; font-weight: var(--font-weight-semibold); text-align: right; font-variant-numeric: tabular-nums; }
      .acc-balance--debt { color: var(--amount-out); }
      .acc-controls { display: flex; align-items: center; gap: 6px; }
      .acc--muted .acc-main, .acc--muted .acc-balance, .acc--muted .acc-logo { opacity: 0.55; }
      /* Each card is its own stacking context (reveal animation): lift the one with an open menu above the next cards. */
      .account-group:has(.acc-menu .popover) { position: relative; z-index: 5; }
      .acc-menu .popover { min-width: 250px; }
      .acc-menu .popover button[role='menuitem'], .acc-menu .popover a[role='menuitem'] { white-space: nowrap; }
      .acc-menu .popover hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid var(--border-primary); }
      .acc-menu .menu-danger, .acc-menu .menu-danger .icon { color: var(--color-red-500); }
      .share-list { display: flex; flex-direction: column; gap: 10px; }
      .share-row { display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(150px, auto); align-items: center; gap: 10px; }
      .share-avatar { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 999px; font-size: 11px; font-weight: var(--font-weight-semibold);
        color: var(--color-white); background-image: linear-gradient(135deg, var(--color-blue-500), var(--color-violet-500)); }
      .share-name { font-size: 14px; }
      .share-hint { font-size: 12.5px; color: var(--text-secondary); }
      @media (max-width: 720px) {
        .acc-row { grid-template-columns: auto minmax(0, 1fr) auto; }
        .acc-chips { grid-column: 2 / -1; justify-content: flex-start; }
        .acc-balance { grid-column: 2; text-align: left; min-width: 0; }
        .wide-select { min-width: 0; width: 100%; }
      }
    `,
  ],
  template: `
    <relay-settings-head icon="wallet" tone="blue" title="Cuentas" subtitle="Activa, archiva o comparte cada cuenta y elige la cuenta por defecto para nuevos movimientos.">
      <button type="button" class="button button--primary" (click)="openCreate()"><relay-icon name="plus" />Nueva cuenta</button>
    </relay-settings-head>
    @if (!ready()) {
      <relay-settings-skeleton shape="stats:4 toolbar card:4 card:3" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    <div class="summary-grid">
      <button type="button" class="sum-tile tone-green" [class.active]="filter() === 'active'" (click)="filter.set('active')">
        <span class="sum-icon"><relay-icon name="circle-check" /></span>
        <span class="sum-value">{{ count('active') }}</span>
        <span class="sum-label">Activas</span>
      </button>
      <button type="button" class="sum-tile tone-gray" [class.active]="filter() === 'inactive'" (click)="filter.set('inactive')">
        <span class="sum-icon"><relay-icon name="archive" /></span>
        <span class="sum-value">{{ count('inactive') }}</span>
        <span class="sum-label">Inactivas o archivadas</span>
      </button>
      <div class="sum-tile tone-orange">
        <span class="sum-icon"><relay-icon name="eye-off" /></span>
        <span class="sum-value">{{ outsideCount() }}</span>
        <span class="sum-label">Fuera de finanzas</span>
      </div>
      <button type="button" class="sum-tile tone-blue" [class.active]="filter() === 'all'" (click)="filter.set('all')">
        <span class="sum-icon"><relay-icon name="layers" /></span>
        <span class="sum-value">{{ count('all') }}</span>
        <span class="sum-label">Todas</span>
      </button>
    </div>

    <section class="card">
      <div class="set-list">
        <div class="set-row tone-indigo">
          <span class="set-icon"><relay-icon name="sparkles" /></span>
          <span class="set-text">
            <strong>Cuenta por defecto</strong>
            <small>Se preselecciona al crear transacciones y pagos.</small>
          </span>
          <span class="set-control">
            <select class="select inline-select wide-select" aria-label="Cuenta por defecto" [disabled]="feedback.busy()"
              [ngModel]="defaultId()" (ngModelChange)="setDefault($event)">
              <option value="">Sin cuenta por defecto</option>
              @for (account of defaultCandidates(); track account.id) {
                <option [value]="account.id">{{ account.name }}</option>
              }
            </select>
          </span>
        </div>
      </div>
    </section>

    @for (group of groups(); track group.type) {
      <section class="card account-group">
        <relay-card-head [icon]="group.icon" [title]="group.label" [count]="group.accounts.length" [divided]="true"
          [style.--tone]="group.color" class="group-head" />
        <div class="set-list">
          @for (account of group.accounts; track account.id) {
            <div class="acc" [class.acc--muted]="account.status !== 'active' || account.archived">
              <div class="acc-row">
                <span class="acc-logo" [class.acc-logo--img]="hasLogo(account)" [style.--tone]="style(account).color" aria-hidden="true">
                  @if (hasLogo(account) && account.logo_url; as url) {
                    <img [src]="url" alt="" loading="lazy" (error)="logoFailed(url)" />
                  } @else {
                    {{ (account.institution_name || account.name).charAt(0) }}
                  }
                </span>
                <a class="acc-main" [routerLink]="['/accounts', account.id]">
                  <strong>{{ account.name }}</strong>
                  <small>{{ account.institution_name || typeLabel(account) }}</small>
                </a>
                <span class="acc-chips">
                  @if (account.archived) {
                    <span class="tag-soft tone-gray"><relay-icon name="archive" />Archivada</span>
                  } @else if (account.status !== 'active') {
                    <span class="tag-soft tone-gray">Inactiva</span>
                  }
                  @if (account.financial_treatment !== 'included') {
                    <span class="tag-soft tone-orange"><relay-icon name="eye-off" />Fuera de finanzas</span>
                  }
                  @if (!account.capabilities.write) {
                    <span class="tag-soft tone-blue">{{ account.capabilities.annotate ? 'Puede anotar' : 'Solo lectura' }}</span>
                  }
                </span>
                <span class="acc-balance" [class.acc-balance--debt]="isDebt(account)">{{ money(account) }}</span>
                <span class="acc-controls">
                  @if (account.capabilities.write) {
                    <button type="button" class="switch" role="switch" [attr.aria-checked]="account.status === 'active'" [disabled]="feedback.busy()"
                      [attr.aria-label]="'Cuenta activa: ' + account.name" [title]="account.status === 'active' ? 'Activa' : 'Inactiva'"
                      (click)="setActive(account, account.status !== 'active')"></button>
                  }
                  <span class="popover-anchor acc-menu" (keydown.escape)="closeMenu()">
                    <button type="button" class="icon-button" aria-haspopup="menu" [attr.aria-expanded]="menuFor() === account.id"
                      [attr.aria-label]="'Más opciones de ' + account.name" title="Más opciones" (click)="toggleMenu(account)">
                      <relay-icon name="ellipsis-vertical" />
                    </button>
                    @if (menuFor() === account.id) {
                      <div class="popover popover--menu" role="menu" animate.leave="motion-pop-out" [attr.aria-label]="'Opciones de ' + account.name">
                        @if (account.capabilities.write) {
                          <button type="button" role="menuitem" (click)="edit(account)">
                            <relay-icon name="pencil-line" />{{ account.accountable_type === 'Loan' ? 'Editar el préstamo' : 'Editar…' }}
                          </button>
                          <button type="button" role="menuitem" [disabled]="feedback.busy()" (click)="closeMenu(); setArchived(account, !account.archived)">
                            <relay-icon [name]="account.archived ? 'undo-2' : 'archive'" />{{ account.archived ? 'Desarchivar' : 'Archivar' }}
                          </button>
                          <button type="button" role="menuitem" [disabled]="feedback.busy()" (click)="closeMenu(); recalculate(account)">
                            <relay-icon name="refresh-cw" />Recalcular saldos
                          </button>
                        }
                        @if (isOwner(account)) {
                          <button type="button" role="menuitem" (click)="openShares(account)"><relay-icon name="users" />Compartir con el hogar…</button>
                        } @else {
                          <button type="button" role="menuitem" [disabled]="feedback.busy()"
                            (click)="closeMenu(); setInclusion(account, account.financial_treatment !== 'included')">
                            <relay-icon [name]="account.financial_treatment === 'included' ? 'eye-off' : 'chart-pie'" />
                            {{ account.financial_treatment === 'included' ? 'Excluir de mis finanzas' : 'Incluir en mis finanzas' }}
                          </button>
                        }
                        <a role="menuitem" [routerLink]="['/accounts', account.id]"><relay-icon name="arrow-right" />Abrir la cuenta</a>
                        @if (isOwner(account)) {
                          <hr />
                          <button type="button" role="menuitem" class="menu-danger" (click)="closeMenu(); deleting.set(account)">
                            <relay-icon name="trash-2" />Eliminar cuenta…
                          </button>
                        }
                      </div>
                      <div class="menu-scrim" (click)="closeMenu()"></div>
                    }
                  </span>
                </span>
              </div>
            </div>
          }
        </div>
      </section>
    } @empty {
      <section class="card"><p class="empty">{{ loaded() ? 'No hay cuentas en este filtro.' : 'Cargando…' }}</p></section>
    }

    @if (sharing(); as account) {
      <relay-account-share animate.leave="motion-dialog-leave" [account]="shareTarget(account)" (changed)="refreshAccounts()" (closed)="sharing.set(null)" />
    }

    @if (deleting(); as account) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar la cuenta?" action="Eliminar cuenta" [phrase]="account.name" [busy]="feedback.busy()"
        [body]="'Se borrarán ' + account.name + ' y todos sus movimientos. Los saldos e informes se recalcularán.'"
        (confirmed)="remove(account)" (cancelled)="deleting.set(null)" />
    }

    @if (creating()) {
      <relay-account-form animate.leave="motion-dialog-leave" (saved)="onCreated()" (closed)="creating.set(false)" />
    }
    @if (editing(); as account) {
      <relay-account-form animate.leave="motion-dialog-leave" [accountId]="account.id" (saved)="onEdited()"
        (logoChanged)="updateLogo($event)" (closed)="editing.set(null)" />
    }
  `,
})
export class AccountsSection {
  private readonly api = inject(SettingsAdminApi);
  private readonly router = inject(Router);
  private readonly finance = inject(Finance);
  private readonly session = inject(Session);
  protected readonly feedback = new Feedback();
  protected readonly classic = classicUrl;
  protected readonly accounts = signal<ManagedAccount[]>([]);
  protected readonly loaded = signal(false);
  protected readonly ready = this.feedback.ready;
  protected readonly defaultId = signal('');
  /** Failed image URLs fall back to the account initial. */
  private readonly brokenLogos = signal<ReadonlySet<string>>(new Set());
  /** Account whose ⋮ menu is open. */
  protected readonly menuFor = signal<string | null>(null);
  /** Account whose sharing dialog is open. */
  protected readonly sharing = signal<ManagedAccount | null>(null);
  protected readonly deleting = signal<ManagedAccount | null>(null);
  protected readonly creating = signal(false);
  /** Account whose edit form is open. */
  protected readonly editing = signal<ManagedAccount | null>(null);
  protected readonly filter = signal<'active' | 'inactive' | 'all'>('active');
  protected readonly filters = [
    { value: 'active' as const, label: 'Activas' },
    { value: 'inactive' as const, label: 'Inactivas o archivadas' },
    { value: 'all' as const, label: 'Todas' },
  ];
  private readonly mine = computed(() => this.accounts().filter((account) => !account.family_managed));
  protected readonly visible = computed(() => this.mine().filter((account) => this.matches(account, this.filter())));
  protected readonly outsideCount = computed(() => this.mine().filter((account) => account.financial_treatment !== 'included').length);
  /** Visible accounts grouped by type, in the classic sidebar order. */
  protected readonly groups = computed(() => {
    const order = Object.keys(ACCOUNT_TYPE_LABELS);
    const groups = new Map<string, ManagedAccount[]>();
    for (const account of this.visible()) {
      const key = TYPE_KEYS[account.accountable_type] ?? 'other';
      groups.set(key, [...(groups.get(key) ?? []), account]);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
      .map(([type, accounts]) => ({
        type,
        label: ACCOUNT_TYPE_LABELS[type] ?? 'Otras cuentas',
        icon: ACCOUNT_TYPE_STYLE[type]?.icon ?? 'wallet',
        color: ACCOUNT_TYPE_STYLE[type]?.color ?? 'var(--text-secondary)',
        accounts,
      }));
  });
  protected readonly defaultCandidates = computed(() =>
    this.mine().filter(
      (account) => account.capabilities.write && account.status === 'active' && !account.archived && ['Depository', 'CreditCard'].includes(account.accountable_type),
    ),
  );

  constructor() {
    void this.load().finally(() => this.feedback.ready.set(true));
  }

  private matches(account: ManagedAccount, filter: 'active' | 'inactive' | 'all'): boolean {
    const active = account.status === 'active' && !account.archived;
    return filter === 'all' || (filter === 'active' ? active : !active);
  }

  protected count(filter: 'active' | 'inactive' | 'all'): number {
    return this.mine().filter((account) => this.matches(account, filter)).length;
  }

  protected isOwner(account: ManagedAccount): boolean {
    return !account.owner_id || account.owner_id === this.session.user()?.id;
  }

  protected style(account: ManagedAccount): { icon: string; color: string } {
    return ACCOUNT_TYPE_STYLE[TYPE_KEYS[account.accountable_type] ?? ''] ?? { icon: 'wallet', color: 'var(--text-secondary)' };
  }

  protected hasLogo(account: ManagedAccount): boolean {
    return !!account.logo_url && !this.brokenLogos().has(account.logo_url);
  }

  protected logoFailed(url: string): void {
    this.brokenLogos.update((urls) => new Set(urls).add(url));
  }

  protected updateLogo({ id, logo_url }: Pick<Account, 'id' | 'logo_url'>): void {
    this.accounts.update((accounts) => accounts.map((account) => (account.id === id ? { ...account, logo_url } : account)));
  }

  protected typeLabel(account: ManagedAccount): string {
    return ACCOUNT_TYPE_LABELS[TYPE_KEYS[account.accountable_type] ?? ''] ?? account.accountable_type;
  }

  protected money(account: ManagedAccount): string {
    return formatMoney(toCents(account.balance, minorUnits(account.currency)), account.currency);
  }

  protected isDebt(account: ManagedAccount): boolean {
    return ['Loan', 'CreditCard', 'OtherLiability'].includes(account.accountable_type);
  }

  protected toggleMenu(account: ManagedAccount): void {
    this.menuFor.set(this.menuFor() === account.id ? null : account.id);
  }

  protected closeMenu(): void {
    this.menuFor.set(null);
  }

  protected openShares(account: ManagedAccount): void {
    this.closeMenu();
    this.sharing.set(account);
  }

  protected shareTarget(account: ManagedAccount): ShareTarget {
    return { id: account.id, name: account.name, owner_id: account.owner_id ?? null };
  }

  protected edit(account: ManagedAccount): void {
    this.closeMenu();
    // A loan's contract, rates and prepayments live on its loan page.
    if (account.accountable_type === 'Loan') void this.router.navigate(['/loans', account.id]);
    else this.editing.set(account);
  }

  protected async onEdited(): Promise<void> {
    this.editing.set(null);
    this.feedback.flash('Cuenta actualizada');
    await this.refreshAccounts();
  }

  protected async refreshAccounts(): Promise<void> {
    await this.load();
    void this.finance.refresh();
  }

  protected openCreate(): void {
    this.creating.set(true);
  }

  protected async onCreated(): Promise<void> {
    this.creating.set(false);
    this.feedback.flash('Cuenta creada');
    await this.load();
    void this.finance.refresh();
  }

  protected async setDefault(id: string): Promise<void> {
    await this.feedback.run('Cuenta por defecto actualizada', async () => {
      await this.api.setDefaultAccount(id || null);
      this.defaultId.set(id);
    });
  }

  protected setInclusion(account: ManagedAccount, included: boolean): Promise<void> {
    return this.change(included ? 'Cuenta incluida en tus finanzas' : 'Cuenta excluida de tus finanzas', () => this.api.setFinanceInclusion(account.id, included));
  }

  protected setActive(account: ManagedAccount, active: boolean): Promise<void> {
    return this.change(active ? 'Cuenta activada' : 'Cuenta desactivada', () => this.api.setAccountStatus(account.id, { active }));
  }

  protected setArchived(account: ManagedAccount, archived: boolean): Promise<void> {
    return this.change(archived ? 'Cuenta archivada' : 'Cuenta desarchivada', () => this.api.setAccountStatus(account.id, { archived }));
  }

  protected recalculate(account: ManagedAccount): Promise<void> {
    return this.change('Recalculando saldos en segundo plano', () => this.api.recalculateAccount(account.id));
  }

  protected async remove(account: ManagedAccount): Promise<void> {
    const ok = await this.feedback.run('Cuenta eliminada', async () => {
      await this.api.deleteAccount(account.id);
    });
    this.deleting.set(null);
    if (ok) {
      await this.load();
      void this.finance.refresh();
    }
  }

  private async change(message: string, action: () => Promise<unknown>): Promise<void> {
    await this.feedback.run(message, async () => {
      await action();
      await this.load();
      void this.finance.refresh();
    });
  }

  private async load(): Promise<void> {
    try {
      this.accounts.set(await this.api.accounts());
      this.loaded.set(true);
    } catch (err) {
      this.feedback.error.set(errorMessage(err));
    }
  }
}
