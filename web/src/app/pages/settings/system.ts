import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Api, errorMessage } from '../../core/api';
import { classicUrl } from '../../core/classic';
import { ACCOUNT_TYPE_LABELS, ACCOUNT_TYPE_STYLE, type Account, Finance } from '../../core/finance';
import { formatMoney, minorUnits } from '../../core/format';
import type { Paged } from '../../core/planning';
import { toCents } from '../../core/planning';
import { Session } from '../../core/session';
import { Icon } from '../../shared/icon';
import {
  ACCOUNTABLE_TYPES,
  type AndroidUpdate,
  type BankAccount,
  type BankConnection,
  type ManagedAccount,
  SettingsAdminApi,
  type SyncRecord,
  androidApkUrl,
  androidReleaseLabel,
} from './admin-api';
import { ConfirmDialog } from './confirm-dialog';
import { AccountFormDialog } from '../accounts/account-form';
import { AccountShareDialog, type ShareTarget } from '../accounts/share-dialog';
import { Feedback, SECTION_STYLES, formatDateTime, formatDay } from './shared';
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

const LOCAL_STYLES = `
  .chips { display: flex; gap: 6px; flex-wrap: wrap; }
  .chip { padding: 5px 12px; border: 1px solid var(--border-secondary); border-radius: 999px; font-size: 13px;
    color: var(--text-secondary); background-color: transparent; cursor: pointer; }
  .chip[aria-pressed='true'] { color: var(--text-primary); border-color: var(--text-primary); }
  .controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
  .mini { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-secondary); }
  .soft { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: var(--font-weight-medium);
    color: var(--tone, var(--text-secondary)); background-color: color-mix(in oklab, var(--tone, var(--text-secondary)) 12%, transparent); }
  .inline-select { width: auto; min-width: 140px; padding: 5px 8px; font-size: 13px; }
  .amount { font-variant-numeric: tabular-nums; font-weight: var(--font-weight-medium); }
  .account-link { color: inherit; text-decoration: none; }
  .account-link:hover strong { text-decoration: underline; }
  .row--muted .row-main { opacity: 0.6; }
  .row-wrap { display: flex; flex-direction: column; border-bottom: 1px solid var(--border-primary); }
  .row-wrap:last-child { border-bottom: 0; }
  .row-wrap > .row { border-bottom: 0; }
  .detail { display: flex; flex-direction: column; gap: 12px; margin: 0 16px 14px 64px; padding: 14px; border-radius: 12px;
    background-color: var(--color-surface-inset); animation: reveal 160ms ease-out; }
  .detail h4 { font-size: 13px; font-weight: var(--font-weight-medium); }
  .detail-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: 14px; }
  .detail-row small { display: block; color: var(--text-secondary); font-size: 12px; }
  .dialog { width: min(520px, calc(100vw - 32px)); padding: 0; border: 0; border-radius: 16px; color: var(--text-primary);
    background-color: var(--color-container); box-shadow: var(--shadow-xl); }
  .dialog::backdrop { background-color: var(--bg-overlay); }
  .dialog-body { display: flex; flex-direction: column; gap: 14px; padding: 20px; }
  .dialog-body header p { margin-top: 2px; font-size: 13px; color: var(--text-secondary); }
  .expand { transition: transform 160ms ease; }
  .expand[data-open='true'] { transform: rotate(180deg); }
  @media (max-width: 720px) { .row { flex-wrap: wrap; } .controls { width: 100%; justify-content: flex-start; } .detail { margin-left: 16px; } }
`;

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

interface ExternalService {
  enabled: boolean;
  configured: boolean;
  environment_override: boolean;
}

const SERVICES: { key: string; setting: string; label: string; hint: string }[] = [
  { key: 'bank_sync', setting: 'external_bank_sync_enabled', label: 'Sincronización bancaria', hint: 'Conexiones con bancos a través de proveedores externos.' },
  { key: 'logos', setting: 'external_logos_enabled', label: 'Logos de comercios e instituciones', hint: 'Descarga logotipos desde un servicio externo.' },
  { key: 'reference_rates', setting: 'external_reference_rates_enabled', label: 'Tipos de referencia', hint: 'Euríbor y otros índices para préstamos.' },
];

interface InstanceStatus {
  external_access: Record<string, ExternalService>;
  /** Effective state of the automatic transfer matcher (RELAY_AUTO_TRANSFER_MATCH_ENABLED wins over the setting). */
  auto_transfer_match?: { enabled: boolean; environment_override: boolean };
  settings: Record<string, boolean | string> & { auto_sync_time: string; auto_sync_timezone: string };
}

interface BackgroundStatus {
  runtime_known: boolean;
  stats: { processes: number; busy: number; enqueued: number; retry_size: number; dead_size: number; scheduled_size: number };
}

interface BackgroundOperation {
  kind?: string;
  record_id?: string;
  id?: string;
  status?: string;
  label?: string;
  name?: string;
  created_at?: string;
}

interface Diagnostic {
  id: string;
  level?: string;
  message?: string;
  source?: string | null;
  provider?: string | null;
  provider_key?: string | null;
  category?: string | null;
  created_at?: string;
}

const SYNC_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'En cola', tone: 'var(--text-secondary)' },
  syncing: { label: 'Sincronizando', tone: 'var(--color-warning)' },
  completed: { label: 'Completada', tone: 'var(--color-success)' },
  failed: { label: 'Error', tone: 'var(--color-destructive)' },
  stale: { label: 'Caducada', tone: 'var(--text-secondary)' },
};

/** Bank connections, syncs and the instance: external services, automatic sync, background jobs and diagnostics. */
@Component({
  selector: 'relay-settings-system',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, RouterLink, Icon, ConfirmDialog, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    LOCAL_STYLES,
    `
      .diag { font-family: var(--font-mono); font-size: 12px; white-space: pre-wrap; word-break: break-word; }
      .level { margin-right: 4px; padding: 1px 6px; border-radius: 6px; font-size: 10.5px; letter-spacing: 0.04em; text-transform: uppercase;
        font-weight: var(--font-weight-semibold); color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent); }
      .edit-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto; gap: 8px; align-items: end; }
      @media (max-width: 720px) { .edit-grid { grid-template-columns: minmax(0, 1fr); } }
      .mini-label { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em;
        text-transform: uppercase; color: var(--text-subdued); }
      .bank { border-top: 1px solid var(--border-primary); }
      .bank:first-child { border-top: 0; }
      .bank--open { background-color: color-mix(in oklab, var(--color-surface-inset) 50%, transparent); }
      .bank-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 14px; padding: 12px 16px; }
      .bank-logo { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px; font-size: 18px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 13%, transparent); }
      .detail { display: flex; flex-direction: column; gap: 10px; margin: 0 16px 14px 68px; padding: 14px; border-radius: 12px;
        background-color: var(--color-surface-inset); animation: reveal 160ms ease-out; }
      .bank-account { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 8px 0;
        border-top: 1px solid var(--border-primary); }
      .bank-account .set-icon { width: 28px; height: 28px; font-size: 14px; }
      .bank-account--danger strong { color: var(--color-red-500); }
      .sync-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 16px 11px 18px;
        border-top: 1px solid var(--border-primary); box-shadow: inset 3px 0 0 var(--tone); }
      .sync-row:first-child { border-top: 0; }
      .sync-row .tag-soft { color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
      .services { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
      .service { display: flex; flex-direction: column; gap: 4px; padding: 14px; border-radius: 14px;
        background-color: color-mix(in oklab, var(--tone) 6%, var(--color-container));
        box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 20%, transparent); }
      .service-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
      .service-icon { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; font-size: 18px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent); }
      .service strong { font-size: 14px; font-weight: var(--font-weight-semibold); }
      .service small { font-size: 12.5px; line-height: 1.4; color: var(--text-secondary); }
      .service-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
      .service-chips .tag-soft:first-child { color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent); }
      .time { width: 110px; padding: 6px 8px; font-size: 13.5px; }
      .zone { width: 170px; padding: 6px 8px; font-size: 13.5px; }
      .ops { margin-top: 4px; }
      .stat-tile .sicon { display: grid; place-items: center; flex-shrink: 0; width: 34px; height: 34px; border-radius: 10px; font-size: 17px;
        color: var(--tone, var(--text-secondary)); background-color: color-mix(in oklab, var(--tone, var(--text-secondary)) 13%, transparent); }
      .diag-row { display: flex; flex-direction: column; gap: 4px; padding: 11px 16px 11px 18px; border-top: 1px solid var(--border-primary);
        box-shadow: inset 3px 0 0 var(--tone); }
      .diag-row:first-child { border-top: 0; }
      .diag-row small { color: var(--text-secondary); }
      .empty-state-row { display: flex; align-items: center; gap: 12px; padding: 16px; }
      .tag-soft relay-icon { font-size: 11px; }
      @media (max-width: 720px) {
        .bank-row { grid-template-columns: auto minmax(0, 1fr); }
        .bank-row .set-control { grid-column: 1 / -1; justify-content: flex-start; flex-wrap: wrap; }
        .detail { margin-left: 16px; }
        .zone { width: 100%; }
      }
    `,
  ],
  template: `
    <relay-settings-head icon="landmark" tone="gray" title="Conexiones y sistema" subtitle="Bancos conectados, sincronizaciones, servicios externos y estado del servidor.">
      <button type="button" class="button button--outline" [disabled]="feedback.busy()" (click)="syncAll()">
        <relay-icon name="refresh-cw" />Sincronizar todo
      </button>
    </relay-settings-head>
    @if (!ready()) {
      <relay-settings-skeleton shape="tiles:4 label card:2 card:4 label card:3 card:2" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    <p class="group-label">Bancos</p>
    <section class="card">
      <relay-card-head icon="landmark" tone="blue" title="Conexiones bancarias" [count]="connections().length"
        subtitle="Autorizar un banco nuevo o renovar el acceso se hace en Relay clásico, que redirige al banco." [divided]="true">
        <a class="button button--primary button--small" [href]="classic('/settings/providers')"><relay-icon name="plus" />Conectar banco</a>
      </relay-card-head>
      <div class="set-list">
        @for (bank of connections(); track bank.id) {
          <div class="bank" [class.bank--open]="expanded() === bank.id">
            <div class="bank-row">
              <span class="bank-logo" [class]="'bank-logo ' + bankTone(bank)" aria-hidden="true"><relay-icon name="landmark" /></span>
              <span class="set-text">
                <strong>{{ bank.name || bank.aspsp_name || 'Conexión' }}</strong>
                <small>{{ bank.aspsp_name || 'Banco' }}{{ bank.country_code ? ' · ' + bank.country_code : '' }} · {{ bank.linked_account_count }} cuentas
                  @if (bank.session_expires_at) { · acceso hasta {{ day(bank.session_expires_at) }} }</small>
              </span>
              <span class="set-control">
                @if (!bank.session_valid) {
                  <span class="tag-soft tone-red"><relay-icon name="circle-alert" />Renovar acceso</span>
                } @else if (bank.pending_account_setup) {
                  <span class="tag-soft tone-orange"><relay-icon name="hourglass" />Cuentas por configurar</span>
                } @else {
                  <span class="tag-soft tone-green"><relay-icon name="circle-check" />Conectado</span>
                }
                <button type="button" class="button button--outline button--small" [disabled]="feedback.busy() || !bank.session_valid" (click)="syncBank(bank)">
                  <relay-icon name="refresh-cw" />Sincronizar
                </button>
                <button type="button" class="icon-button" [attr.aria-expanded]="expanded() === bank.id" [attr.aria-label]="'Opciones de ' + (bank.name || 'la conexión')"
                  (click)="toggle(bank)"><relay-icon name="chevron-down" class="expand" [attr.data-open]="expanded() === bank.id" /></button>
              </span>
            </div>
            @if (expanded() === bank.id) {
              <div class="detail motion-expand" animate.leave="motion-collapse">
                <form class="edit-grid" (ngSubmit)="saveBank(bank)">
                  <label class="form-field">
                    <span class="form-field__label">Nombre</span>
                    <input class="form-field__input" name="bank_name" [(ngModel)]="bankName" />
                  </label>
                  <label class="form-field">
                    <span class="form-field__label">Importar desde</span>
                    <input class="form-field__input" type="date" name="bank_start" [(ngModel)]="bankStart" />
                  </label>
                  <button type="submit" class="button button--secondary" [disabled]="feedback.busy()">Guardar</button>
                </form>
                <span class="mini-label"><relay-icon name="wallet" />Cuentas del banco</span>
                @for (item of bankAccounts(); track item.id) {
                  <div class="bank-account">
                    <span class="set-icon" [class.tone-green]="item.linked" [class.tone-orange]="!item.linked"><relay-icon [name]="item.linked ? 'link-2' : 'circle-plus'" /></span>
                    <span class="set-text">
                      <strong>{{ item.name || 'Cuenta' }}</strong>
                      <small>{{ item.currency }}{{ item.linked ? ' · vinculada a ' + accountName(item.account_id) : ' · sin vincular' }}</small>
                    </span>
                    @if (item.linked && item.account_id) {
                      <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="unlink(item)">Desvincular</button>
                    } @else {
                      <span class="set-control">
                        <select class="select inline-select" [attr.aria-label]="'Destino de ' + (item.name || 'la cuenta')" [(ngModel)]="targets[item.id]" [name]="'target-' + item.id">
                          <option value="">Crear cuenta nueva…</option>
                          @for (account of linkable(); track account.id) {
                            <option [value]="account.id">Vincular a {{ account.name }}</option>
                          }
                        </select>
                        @if (!targets[item.id]) {
                          <select class="select inline-select" aria-label="Tipo de cuenta nueva" [(ngModel)]="types[item.id]" [name]="'type-' + item.id">
                            @for (option of accountTypes; track option.value) {
                              <option [value]="option.value">{{ option.label }}</option>
                            }
                          </select>
                        }
                        <button type="button" class="button button--primary button--small" [disabled]="feedback.busy()" (click)="setup(bank, item)">Configurar</button>
                      </span>
                    }
                  </div>
                } @empty {
                  <p class="empty">{{ bankAccountsLoaded() ? 'El banco no ha devuelto cuentas.' : 'Cargando…' }}</p>
                }
                <div class="bank-account bank-account--danger">
                  <span class="set-icon tone-red"><relay-icon name="circle-x" /></span>
                  <span class="set-text"><strong>Desconectar banco</strong><small>Deja de sincronizar. Las cuentas y sus movimientos se conservan.</small></span>
                  <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()" (click)="disconnecting.set(bank)">Desconectar</button>
                </div>
              </div>
            }
          </div>
        } @empty {
          <div class="empty-state-row">
            <span class="set-icon tone-blue"><relay-icon name="landmark" /></span>
            <span class="set-text">
              <strong>{{ loaded() ? 'No hay bancos conectados' : 'Cargando…' }}</strong>
              @if (loaded()) {
                <small>Conecta tu banco para importar movimientos automáticamente, o importa extractos desde Importaciones.</small>
              }
            </span>
          </div>
        }
      </div>
    </section>

    <section class="card">
      <relay-card-head icon="refresh-cw" tone="indigo" title="Sincronizaciones recientes" subtitle="Últimas importaciones de bancos y proveedores."
        [count]="syncs().length" [divided]="true" collapsible [(open)]="syncsOpen" />
      @if (syncsOpen()) {
      <div class="set-list">
        @for (sync of syncs(); track sync.id) {
          <div class="sync-row" [style.--tone]="syncStatus(sync).tone">
            <span class="set-text">
              <strong>{{ syncTarget(sync) }}</strong>
              <small>{{ dateTime(sync.created_at) }}</small>
            </span>
            <span class="set-control">
              <span class="tag-soft">{{ syncStatus(sync).label }}</span>
              @if (sync.status === 'pending' || sync.status === 'syncing') {
                <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="cancelSync(sync)">Cancelar</button>
              }
            </span>
          </div>
        } @empty {
          <p class="empty" style="padding: 14px 16px">{{ loaded() ? 'Sin sincronizaciones recientes.' : 'Cargando…' }}</p>
        }
      </div>
      }
    </section>

    @if (android()?.release; as release) {
      <p class="group-label">Aplicación</p>
      <section class="card">
        <relay-card-head icon="smartphone" tone="green" title="Aplicación Android"
          subtitle="Instala Relay en tu móvil Android con la versión que incluye este servidor. Las siguientes se actualizan desde la propia app." [divided]="true" />
        <div class="set-list">
          <div class="set-row tone-green">
            <span class="set-icon"><relay-icon name="download" /></span>
            <span class="set-text"><strong>Relay para Android</strong><small>{{ androidLabel(release) }}</small></span>
            <span class="set-control">
              <a class="button button--primary button--small" [href]="apkUrl(release)" download><relay-icon name="download" />Descargar APK</a>
            </span>
          </div>
        </div>
      </section>
    }

    @if (isAdmin()) {
      @if (instance(); as status) {
        <p class="group-label">Servidor</p>
        <section class="card">
          <relay-card-head icon="globe" tone="violet" title="Servicios externos"
            subtitle="Relay funciona sin conexión a terceros; activa solo lo que necesites. Las claves se configuran en el servidor." />
          <div class="services">
            @for (service of services; track service.key) {
              <div class="service" [class]="'service ' + serviceTone(status, service)">
                <div class="service-top">
                  <span class="service-icon"><relay-icon [name]="serviceIcon(service.key)" /></span>
                  <button type="button" class="switch" role="switch" [attr.aria-label]="service.label" [attr.aria-checked]="setting(service.setting)"
                    [disabled]="feedback.busy() || status.external_access[service.key]?.environment_override" (click)="toggleSetting(service.setting)"></button>
                </div>
                <strong>{{ service.label }}</strong>
                <small>{{ service.hint }}</small>
                <span class="service-chips">
                  <span class="tag-soft">{{ setting(service.setting) ? 'Activado' : 'Desactivado' }}</span>
                  @if (!status.external_access[service.key]?.configured) {
                    <span class="tag-soft tone-gray">Sin configurar</span>
                  }
                  @if (status.external_access[service.key]?.environment_override) {
                    <span class="tag-soft tone-blue">Fijado por el entorno</span>
                  }
                </span>
              </div>
            }
          </div>
        </section>

        <section class="card">
          <relay-card-head icon="clock" tone="orange" title="Sincronización automática y registro" [divided]="true" />
          <div class="set-list">
            <div class="set-row tone-orange">
              <span class="set-icon"><relay-icon name="refresh-cw" /></span>
              <span class="set-text"><strong>Sincronizar cada día</strong><small>Actualiza cuentas conectadas y recalcula saldos a la hora indicada.</small></span>
              <span class="set-control">
                <button type="button" class="switch" role="switch" aria-label="Sincronizar cada día" [attr.aria-checked]="setting('auto_sync_enabled')"
                  [disabled]="feedback.busy()" (click)="toggleSetting('auto_sync_enabled')"></button>
              </span>
            </div>
            <div class="set-row tone-blue">
              <span class="set-icon"><relay-icon name="clock" /></span>
              <span class="set-text"><strong>Hora y zona horaria</strong><small>Cuándo se lanza la sincronización diaria.</small></span>
              <span class="set-control">
                <input class="select time" type="time" name="sync_time" aria-label="Hora" [(ngModel)]="syncTime" (change)="update({ auto_sync_time: syncTime })" />
                <input class="select zone" name="sync_zone" aria-label="Zona horaria" [(ngModel)]="syncZone" (change)="update({ auto_sync_timezone: syncZone })" />
              </span>
            </div>
            <div class="set-row tone-violet">
              <span class="set-icon"><relay-icon name="arrow-right-left" /></span>
              <span class="set-text"><strong>Emparejador automático de transferencias</strong>
                <small>Al sincronizar e importar, une como transferencia un cargo y un abono del mismo importe entre tus cuentas en fechas cercanas.
                  Cada cuenta puede excluirse en su configuración.</small>
                @if (status.auto_transfer_match?.environment_override) {
                  <span class="service-chips"><span class="tag-soft tone-blue">Fijado por el entorno</span></span>
                }
              </span>
              <span class="set-control">
                <button type="button" class="switch" role="switch" aria-label="Emparejador automático de transferencias" [attr.aria-checked]="transferMatch(status)"
                  [disabled]="feedback.busy() || status.auto_transfer_match?.environment_override" (click)="toggleSetting('auto_transfer_match_enabled')"></button>
              </span>
            </div>
            <div class="set-row tone-green">
              <span class="set-icon"><relay-icon name="mail" /></span>
              <span class="set-text"><strong>Confirmar el correo al registrarse</strong><small>Los usuarios nuevos deben verificar su dirección.</small></span>
              <span class="set-control">
                <button type="button" class="switch" role="switch" aria-label="Confirmar correo" [attr.aria-checked]="setting('require_email_confirmation')"
                  [disabled]="feedback.busy()" (click)="toggleSetting('require_email_confirmation')"></button>
              </span>
            </div>
          </div>
        </section>
        <relay-callout kind="info" icon="settings">Registro abierto o por invitación, códigos de invitación, hogar por defecto, clave de logotipos y vaciar la caché:
          <a class="link" routerLink="/settings" [queryParams]="{ section: 'hosting' }">Self-hosting</a>. Trabajos atascados y registro completo:
          <a class="link" routerLink="/settings" [queryParams]="{ section: 'jobs' }">Trabajos en segundo plano</a> y
          <a class="link" routerLink="/settings" [queryParams]="{ section: 'debug' }">Depuración</a>.</relay-callout>
      }

      @if (background(); as jobs) {
        <section class="card">
          <relay-card-head icon="activity" tone="green" title="Tareas en segundo plano" />
          <div class="stat-grid">
            <div class="stat-tile tone-blue"><span class="sicon"><relay-icon name="activity" /></span><span><strong>{{ jobs.stats.processes }}</strong><small>Procesos</small></span></div>
            <div class="stat-tile tone-green"><span class="sicon"><relay-icon name="loader-circle" /></span><span><strong>{{ jobs.stats.busy }}</strong><small>Trabajando</small></span></div>
            <div class="stat-tile tone-indigo"><span class="sicon"><relay-icon name="list-checks" /></span><span><strong>{{ jobs.stats.enqueued }}</strong><small>En cola</small></span></div>
            <div class="stat-tile" [class.tone-orange]="jobs.stats.retry_size > 0" [class.tone-gray]="!jobs.stats.retry_size">
              <span class="sicon"><relay-icon name="refresh-cw" /></span><span><strong>{{ jobs.stats.retry_size }}</strong><small>Reintentos</small></span></div>
            <div class="stat-tile" [class.tone-red]="jobs.stats.dead_size > 0" [class.tone-gray]="!jobs.stats.dead_size">
              <span class="sicon"><relay-icon name="circle-x" /></span><span><strong>{{ jobs.stats.dead_size }}</strong><small>Fallidas</small></span></div>
          </div>
          @if (operations().length) {
            <div class="set-list ops">
              @for (operation of operations(); track $index) {
                <div class="set-row tone-indigo">
                  <span class="set-icon"><relay-icon name="loader-circle" /></span>
                  <span class="set-text">
                    <strong>{{ operation.label || operation.name || operation.kind }}</strong>
                    <small>{{ operation.status }} · {{ dateTime(operation.created_at) }}</small>
                  </span>
                  <span class="set-control">
                    @if (operation.kind && (operation.record_id || operation.id) && (operation.status === 'pending' || operation.status === 'processing')) {
                      <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="cancelOperation(operation)">Cancelar</button>
                    }
                  </span>
                </div>
              }
            </div>
          }
        </section>
      }

      <section class="card">
        <relay-card-head icon="circle-alert" tone="red" title="Diagnóstico" subtitle="Avisos y errores recientes de sincronizaciones e importaciones." [divided]="true"
          collapsible [(open)]="diagnosticsOpen">
          @if (diagnosticsOpen()) {
          <select class="select inline-select" aria-label="Nivel" [ngModel]="level()" (ngModelChange)="setLevel($event)">
            <option value="">Todos los niveles</option>
            <option value="error">Errores</option>
            <option value="warn">Avisos</option>
            <option value="info">Información</option>
          </select>
          }
        </relay-card-head>
        @if (diagnosticsOpen()) {
        <div class="set-list">
          @for (entry of diagnostics(); track entry.id) {
            <div class="diag-row" [style.--tone]="tone(entry.level)">
              <small><span class="level">{{ entry.level || 'info' }}</span>
                {{ entry.provider_key || entry.provider || entry.category || entry.source || '' }} · {{ dateTime(entry.created_at) }}</small>
              <span class="diag">{{ entry.message }}</span>
            </div>
          } @empty {
            <div class="empty-state-row">
              <span class="set-icon tone-green"><relay-icon name="circle-check" /></span>
              <span class="set-text"><strong>{{ loaded() ? 'Sin avisos recientes' : 'Cargando…' }}</strong>
                @if (loaded()) { <small>Las sincronizaciones e importaciones no han dejado errores.</small> }</span>
            </div>
          }
        </div>
        }
      </section>
    }

    @if (disconnecting(); as bank) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Desconectar el banco?" action="Desconectar" [busy]="feedback.busy()" [phrase]="bank.name || bank.aspsp_name || 'DESCONECTAR'"
        body="Relay dejará de importar movimientos de este banco. Las cuentas y su historial se conservan."
        (confirmed)="disconnect(bank)" (cancelled)="disconnecting.set(null)" />
    }
  `,
})
export class SystemSection {
  private readonly raw = inject(Api);
  private readonly api = inject(SettingsAdminApi);
  private readonly session = inject(Session);
  protected readonly feedback = new Feedback();
  protected readonly classic = classicUrl;
  protected readonly dateTime = formatDateTime;
  protected readonly day = formatDay;
  protected readonly services = SERVICES;
  protected readonly accountTypes = ACCOUNTABLE_TYPES;
  protected readonly connections = signal<BankConnection[]>([]);
  protected readonly accounts = signal<ManagedAccount[]>([]);
  protected readonly syncs = signal<SyncRecord[]>([]);
  protected readonly expanded = signal<string | null>(null);
  /** Both long lists start folded, like disclosures: the header shows how many there are. */
  protected readonly syncsOpen = signal(false);
  protected readonly diagnosticsOpen = signal(false);
  protected readonly bankAccounts = signal<BankAccount[]>([]);
  protected readonly bankAccountsLoaded = signal(false);
  protected readonly disconnecting = signal<BankConnection | null>(null);
  protected readonly instance = signal<InstanceStatus | null>(null);
  protected readonly background = signal<BackgroundStatus | null>(null);
  protected readonly operations = signal<BackgroundOperation[]>([]);
  protected readonly diagnostics = signal<Diagnostic[]>([]);
  /** The Android build bundled with this server (null while loading or when the image ships none). */
  protected readonly android = signal<AndroidUpdate | null>(null);
  protected readonly apkUrl = androidApkUrl;
  protected readonly androidLabel = androidReleaseLabel;
  protected readonly level = signal('');
  protected readonly loaded = signal(false);
  /** Set once every first request settled: the section shows its content at once. */
  protected readonly ready = this.loaded;
  protected readonly isAdmin = computed(() => ['admin', 'super_admin'].includes(this.session.user()?.role ?? ''));
  protected readonly linkable = computed(() => this.accounts().filter((account) => account.capabilities.write && !account.family_managed));
  protected targets: Record<string, string> = {};
  protected types: Record<string, string> = {};
  protected bankName = '';
  protected bankStart = '';
  protected syncTime = '';
  protected syncZone = '';

  protected serviceIcon(key: string): string {
    return ({ bank_sync: 'landmark', logos: 'store', reference_rates: 'percent' } as Record<string, string>)[key] ?? 'globe';
  }

  /** Tile colour: green when on, orange when on but not configured, grey when off. */
  protected serviceTone(status: InstanceStatus, service: { key: string; setting: string }): string {
    if (!this.setting(service.setting)) return 'tone-gray';
    return status.external_access[service.key]?.configured ? 'tone-green' : 'tone-orange';
  }

  protected bankTone(bank: BankConnection): string {
    if (!bank.session_valid) return 'tone-red';
    return bank.pending_account_setup ? 'tone-orange' : 'tone-blue';
  }

  constructor() {
    void this.load();
  }

  protected setting(key: string): boolean {
    return Boolean(this.instance()?.settings?.[key]);
  }

  /** The matcher's effective state: an environment override wins over the stored setting. */
  protected transferMatch(status: InstanceStatus): boolean {
    return status.auto_transfer_match?.enabled ?? this.setting('auto_transfer_match_enabled');
  }

  protected tone(level: string | undefined): string {
    if (level === 'error') return 'var(--color-destructive)';
    if (level === 'warn' || level === 'warning') return 'var(--color-warning)';
    return 'var(--text-secondary)';
  }

  protected syncStatus(sync: SyncRecord): { label: string; tone: string } {
    if (sync.failed) return SYNC_STATUS['failed'];
    return SYNC_STATUS[sync.status] ?? { label: sync.status, tone: 'var(--text-secondary)' };
  }

  protected syncTarget(sync: SyncRecord): string {
    if (sync.syncable_type === 'Family') return 'Todo el hogar';
    if (sync.syncable_type === 'Account') return this.accountName(sync.syncable_id);
    const bank = this.connections().find((item) => item.id === sync.syncable_id);
    return bank?.name || bank?.aspsp_name || 'Conexión bancaria';
  }

  protected accountName(id: string | null): string {
    return this.accounts().find((account) => account.id === id)?.name ?? 'otra cuenta';
  }

  protected async toggle(bank: BankConnection): Promise<void> {
    if (this.expanded() === bank.id) {
      this.expanded.set(null);
      return;
    }
    this.expanded.set(bank.id);
    this.bankName = bank.name ?? '';
    this.bankStart = bank.sync_start_date ?? '';
    await this.loadBankAccounts(bank);
  }

  protected async syncAll(): Promise<void> {
    await this.feedback.run('Sincronización del hogar en marcha', async () => {
      await this.api.syncFamily();
      await this.loadSyncs();
    });
  }

  protected async syncBank(bank: BankConnection): Promise<void> {
    await this.feedback.run('Sincronización en marcha', async () => {
      await this.api.syncBank(bank.id);
      await this.loadSyncs();
    });
  }

  protected async cancelSync(sync: SyncRecord): Promise<void> {
    await this.feedback.run('Cancelación solicitada', async () => {
      await this.api.cancelSync(sync.id);
      await this.loadSyncs();
    });
  }

  protected async saveBank(bank: BankConnection): Promise<void> {
    await this.feedback.run('Conexión guardada', async () => {
      await this.api.updateBankConnection(bank.id, {
        ...(this.bankName.trim() ? { name: this.bankName.trim() } : {}),
        ...(this.bankStart ? { sync_start_date: this.bankStart } : {}),
      });
      this.connections.set(await this.api.bankConnections());
    });
  }

  protected async setup(bank: BankConnection, item: BankAccount): Promise<void> {
    const target = this.targets[item.id];
    await this.feedback.run(target ? 'Cuenta vinculada' : 'Cuenta creada y vinculada', async () => {
      if (target) await this.api.linkBankAccount(bank.id, item.id, target);
      else await this.api.setupBankAccount(bank.id, item.id, this.types[item.id] || 'Depository');
      await Promise.all([this.loadBankAccounts(bank), this.reloadAccounts()]);
      this.connections.set(await this.api.bankConnections());
    });
  }

  protected async unlink(item: BankAccount): Promise<void> {
    if (!item.account_id) return;
    const bank = this.connections().find((row) => row.id === this.expanded());
    await this.feedback.run('Cuenta desvinculada', async () => {
      await this.api.unlinkAccount(item.account_id!);
      if (bank) await this.loadBankAccounts(bank);
    });
  }

  protected async disconnect(bank: BankConnection): Promise<void> {
    const ok = await this.feedback.run('Banco desconectado', async () => {
      await this.api.disconnectBank(bank.id);
      this.connections.set(await this.api.bankConnections());
    });
    this.disconnecting.set(null);
    if (ok) this.expanded.set(null);
  }

  protected toggleSetting(key: string): void {
    void this.update({ [key]: !this.setting(key) });
  }

  /** Instance settings need a preview token first (preview_instance_settings → update_instance_settings). */
  protected async update(changes: Record<string, unknown>): Promise<void> {
    await this.feedback.run('Ajuste guardado', async () => {
      const preview = await this.raw.action<{ preview_token: string }>('preview_instance_settings', changes);
      await this.raw.write('update_instance_settings', { ...changes, preview_token: preview.preview_token });
      await this.loadInstance();
    });
  }

  protected async cancelOperation(operation: BackgroundOperation): Promise<void> {
    await this.feedback.run('Tarea cancelada', async () => {
      await this.raw.write('cancel_background_operation', { kind: operation.kind, record_id: operation.record_id ?? operation.id });
      await this.loadOperations();
    });
  }

  protected async setLevel(level: string): Promise<void> {
    this.level.set(level);
    try {
      await this.loadDiagnostics();
    } catch (err) {
      this.feedback.error.set(errorMessage(err));
    }
  }

  private async loadBankAccounts(bank: BankConnection): Promise<void> {
    this.bankAccountsLoaded.set(false);
    this.bankAccounts.set([]);
    try {
      this.bankAccounts.set(await this.api.bankAccounts(bank.id));
    } catch (err) {
      this.feedback.error.set(errorMessage(err));
    } finally {
      this.bankAccountsLoaded.set(true);
    }
  }

  private async loadSyncs(): Promise<void> {
    this.syncs.set(await this.api.syncs());
  }

  private async reloadAccounts(): Promise<void> {
    this.accounts.set(await this.api.accounts());
  }

  private async loadInstance(): Promise<void> {
    const status = await this.raw.action<InstanceStatus>('get_instance_status');
    this.instance.set(status);
    this.syncTime = String(status.settings.auto_sync_time ?? '');
    this.syncZone = String(status.settings.auto_sync_timezone ?? '');
  }

  private async loadOperations(): Promise<void> {
    const result = await this.raw.action<Paged<BackgroundOperation>>('list_background_operations', { per_page: 10 });
    this.operations.set(result.data);
  }

  private async loadDiagnostics(): Promise<void> {
    const result = await this.raw.action<Paged<Diagnostic>>('list_diagnostics', { per_page: 15, ...(this.level() ? { level: this.level() } : {}) });
    this.diagnostics.set(result.data);
  }

  private async load(): Promise<void> {
    // Optional: a server without a bundled APK (or an older one) simply shows no card.
    this.api.androidRelease().then((update) => this.android.set(update.enabled ? update : null), () => this.android.set(null));
    const tasks: Promise<unknown>[] = [
      this.api.bankConnections().then((items) => this.connections.set(items)),
      this.reloadAccounts(),
      this.loadSyncs(),
    ];
    if (this.isAdmin()) {
      tasks.push(
        this.loadInstance(),
        this.raw.action<BackgroundStatus>('get_background_status').then((status) => this.background.set(status)),
        this.loadOperations(),
        this.loadDiagnostics(),
      );
    }
    const results = await Promise.allSettled(tasks);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) this.feedback.error.set(errorMessage((failed as PromiseRejectedResult).reason));
    this.loaded.set(true);
  }
}
