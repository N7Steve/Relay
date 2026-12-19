import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { Api, errorMessage } from '../core/api';
import { fetchBalances } from '../core/balances';
import { BankEvidenceApi, type BankBalanceGap, bankBalanceGap } from '../core/bank-evidence';
import { type ConsolidationList, Curation, consolidationHeadline } from '../core/curation';
import { type Account, Finance } from '../core/finance';
import { formatMoney, isoDate, minorUnits } from '../core/format';
import { toCents } from '../core/planning';
import { PollTimer } from '../core/poll';
import { storedSignal } from '../core/prefs';
import { Session } from '../core/session';
import { Transactions } from '../core/transactions';
import { AccountLogo } from '../shared/account-logo';
import { type BalancePoint, BalanceChart, trimLeadingFlat } from '../shared/balance-chart';
import { Icon } from '../shared/icon';
import { TransactionList } from '../shared/transaction-list';
import { AccountFormDialog } from './accounts/account-form';
import { AccountCuration } from './accounts/curation';
import { AccountsApi, type AccountWithDetails, type PortfolioPerformance } from './accounts/api';
import { AccountHoldings } from './accounts/holdings';
import { AccountShareDialog, type ShareTarget } from './accounts/share-dialog';
import { INVESTMENT_TAX_TREATMENTS } from './accounts/options';
import { AccountTrades } from './accounts/trades';
import { AccountValuations } from './accounts/valuations';
import { LoanDetailPage } from './loans/loan-detail';
import { SettingsAdminApi } from './settings/admin-api';
import { ConfirmDialog } from './settings/confirm-dialog';
import { TabIndicator } from '../shared/tab-indicator';

type Range = '7d' | '30d' | '90d' | 'ytd' | '365d' | '5y' | 'all';
type Tab = 'activity' | 'holdings' | 'trades' | 'valuations' | 'loan';

/**
 * Tabs of an account page, in classic's order (UI::AccountPage#tabs), plus trades and balance updates.
 * Plain accounts open straight on their activity: their balance updates live in the page menu
 * (hasBalanceMenu) instead of an Actividad/Saldos pair; positions and managed portfolios keep the tab.
 */
export function accountTabs(
  type: string | null | undefined,
  details: Pick<AccountWithDetails['details'], 'managed_portfolio' | 'supports_trades' | 'contract_managed'> | null,
): { value: Tab; label: string }[] {
  const tabs: { value: Tab; label: string }[] = [{ value: 'activity', label: 'Actividad' }];
  if ((type === 'investment' && !details?.managed_portfolio) || type === 'crypto') tabs.unshift({ value: 'holdings', label: 'Posiciones' });
  if (type === 'investment' && details?.supports_trades && !details.managed_portfolio) tabs.push({ value: 'trades', label: 'Operaciones' });
  if (type === 'loan') tabs.push({ value: 'loan', label: 'Préstamo' });
  else if (details && (details.managed_portfolio || tabs.length > 1)) tabs.push({ value: 'valuations', label: details.managed_portfolio ? 'Valor' : 'Saldos' });
  return tabs;
}

/** Accounts whose balance updates moved from the removed Saldos tab to the page menu. */
export function hasBalanceMenu(type: string | null | undefined, details: Parameters<typeof accountTabs>[1]): boolean {
  return !!details && type !== 'loan' && !accountTabs(type, details).some((tab) => tab.value === 'valuations');
}

const RANGES: { value: Range; label: string; comparison: string }[] = [
  { value: '7d', label: '7D', comparison: 'últimos 7 días' },
  { value: '30d', label: '30D', comparison: 'últimos 30 días' },
  { value: '90d', label: '90D', comparison: 'últimos 90 días' },
  { value: 'ytd', label: 'Este año', comparison: 'principio de año' },
  { value: '365d', label: '1A', comparison: 'último año' },
  { value: '5y', label: '5A', comparison: 'últimos 5 años' },
  { value: 'all', label: 'Todo', comparison: 'el inicio' },
];

export function rangeStart(range: Range, today = new Date()): string | undefined {
  const back = (days: number) => isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
  switch (range) {
    case '7d':
      return back(7);
    case '30d':
      return back(30);
    case '90d':
      return back(90);
    case 'ytd':
      return isoDate(new Date(today.getFullYear(), 0, 1));
    case '365d':
      return back(365);
    case '5y':
      return back(1826);
    default:
      return undefined;
  }
}

/** Favourable direction: assets up, debts down (classic Trend). */
export function trendTone(change: number, classification: 'asset' | 'liability'): 'positive' | 'negative' | 'neutral' {
  if (change === 0) return 'neutral';
  return (change > 0) === (classification === 'asset') ? 'positive' : 'negative';
}

const CHART_TITLES: Record<string, string> = {
  loan: 'Deuda pendiente',
  credit_card: 'Saldo de la deuda',
  other_liability: 'Saldo de la deuda',
  property: 'Valor estimado',
  vehicle: 'Valor estimado',
  investment: 'Valor total',
  crypto: 'Valor total',
};

@Component({
  selector: 'relay-account-detail',
  host: { class: 'motion-children' },
  imports: [
    RouterLink,
    Icon,
    AccountLogo,
    BalanceChart,
    TransactionList,
    LoanDetailPage,
    AccountFormDialog,
    AccountShareDialog,
    AccountHoldings,
    AccountTrades,
    AccountValuations,
    AccountCuration,
    ConfirmDialog,
    TabIndicator,
  ],
  styles: `
    .chart-controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
    .chart-value[data-tone='positive'] { color: var(--amount-in); }
    .chart-value[data-tone='negative'] { color: var(--amount-out); }
    .bank-gap { display: inline-flex; align-items: flex-start; gap: 5px; margin-top: 4px; font-size: 12px; color: var(--color-warning); text-decoration: none; }
    .bank-gap relay-icon { flex: none; margin-top: 1px; }
    .bank-gap:hover span { text-decoration: underline; }
    .consolidation-mark { display: inline-flex; align-items: center; gap: 5px; margin-top: 4px; padding: 0; border: 0; background: none; cursor: pointer;
      font-size: 12px; color: var(--text-secondary); }
    .consolidation-mark[data-tone='warning'] { color: var(--color-warning); }
    .consolidation-mark:hover span { text-decoration: underline; }
    .performance-skeleton { display: inline-block; width: 9rem; height: 28px; }
    .performance-note { margin: 0; padding: 0 16px 12px; font-size: 12.5px; }
  `,
  template: `
    @if (account(); as current) {
      <header class="account-header">
        <relay-account-logo [account]="current" size="md" />
        <div class="account-header-text">
          <h1>
            <span class="truncate">{{ current.name }}</span>
            @if (current.shared || current.household) {
              <relay-icon name="users" class="header-mark" title="Compartida" />
            }
          </h1>
          <p class="muted">{{ current.subtype_label }}{{ current.institution_name ? ' · ' + current.institution_name : '' }}{{ current.owner && managed() ? ' · de ' + current.owner.name : '' }}{{ taxLabel() ? ' · ' + taxLabel() : '' }}</p>
        </div>
        @if (details()?.draft && canEdit()) {
          <button type="button" class="button button--outline button--small" (click)="edit()">Completar configuración</button>
        }
        @if (current.capabilities.write) {
          <button type="button" class="icon-button" [attr.aria-label]="syncLabel()" [title]="syncLabel()" [disabled]="syncing()" (click)="sync()">
            <relay-icon [name]="syncing() ? 'loader-circle' : 'refresh-cw'" [class.spin]="syncing()" />
          </button>
        }
        <div class="popover-anchor">
          <button type="button" class="icon-button" aria-label="Más acciones" [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">
            <relay-icon name="ellipsis" />
          </button>
          @if (menuOpen()) {
            <div class="popover popover--menu popover--right" role="menu" animate.leave="motion-pop-out">
              @if (canEdit()) {
                <button type="button" role="menuitem" (click)="edit()"><relay-icon name="pencil-line" />{{ current.account_type === 'loan' ? 'Editar el préstamo' : 'Editar' }}</button>
              }
              @if (balanceMenu()) {
                @if (canAddBalance()) {
                  <button type="button" role="menuitem" (click)="menuOpen.set(false); balances.set('new')"><relay-icon name="circle-dollar-sign" />Nuevo saldo</button>
                }
                <button type="button" role="menuitem" (click)="menuOpen.set(false); balances.set('list')"><relay-icon name="list" />Historial de saldos</button>
              }
              @if (!managed()) {
                <button type="button" role="menuitem" (click)="menuOpen.set(false); sharing.set(true)"><relay-icon name="users" />Compartir</button>
              }
              @if (canEdit() && !managed() && (current.household || current.shared)) {
                <a role="menuitem" [routerLink]="['/household/setup', current.id]"><relay-icon name="house" />Configurar hogar</a>
              }
              @if (importType(); as type) {
                <a role="menuitem" routerLink="/settings" [queryParams]="{ section: 'imports', import: 'new', type: type, account_id: current.id }">
                  <relay-icon name="file-up" />{{ type === 'TradeImport' ? 'Importar operaciones' : 'Importar movimientos' }}
                </a>
              }
              <button type="button" role="menuitem" (click)="menuOpen.set(false); curating.set(true)">
                <relay-icon name="shield-check" />Consolidación y revisión
              </button>
              <a role="menuitem" routerLink="/knowledge" [queryParams]="{ account_id: current.id }">
                <relay-icon name="lightbulb" />Conocimiento
              </a>
              <a role="menuitem" routerLink="/settings" [queryParams]="{ section: 'bank_evidence', account_id: current.id }">
                <relay-icon name="landmark" />Evidencia bancaria
              </a>
              @if (owned() && details()?.linked) {
                <button type="button" role="menuitem" (click)="menuOpen.set(false); confirming.set('unlink')"><relay-icon name="unlink" />Desvincular del banco</button>
              }
              @if (owned() && details() && !details()!.linked) {
                <button type="button" role="menuitem" class="menu-danger" (click)="menuOpen.set(false); confirming.set('delete')"><relay-icon name="trash-2" />Eliminar cuenta</button>
              }
            </div>
            <div class="menu-scrim" (click)="menuOpen.set(false)"></div>
          }
        </div>
      </header>
      @if (notice(); as message) {
        <p class="alert alert--ok" role="status"><relay-icon name="circle-check" />{{ message }}</p>
      }
      @if (actionError(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }

      @if (managed()) {
        <p class="alert alert--info"><relay-icon name="info" />Gestionas esta cuenta desde la sección Familia; no forma parte de tus finanzas.</p>
      }

      <section class="card chart-card">
        <div class="chart-card-top">
          @if (performanceView()) {
            <div>
              <p class="chart-title">Rentabilidad</p>
              @if (performance(); as result) {
                <p class="chart-value privacy-sensitive" [attr.data-tone]="returnTone()">{{ signedMoney(result.profit_loss, result.currency) }}</p>
                <p class="trend" [attr.data-tone]="returnTone()">
                  @if (ratePercent(); as rate) {
                    <span class="trend-percent"><relay-icon [name]="returnIcon()" />{{ rate }}</span>
                  }
                  <span class="muted">desde {{ comparison() }}</span>
                </p>
              } @else {
                <p class="chart-value"><span class="skeleton performance-skeleton"></span></p>
              }
            </div>
          } @else {
            <div>
              <p class="chart-title">{{ chartTitle() }}</p>
              <p class="chart-value privacy-sensitive">{{ balance() }}</p>
              @if (bankGap(); as gap) {
                <a class="bank-gap" routerLink="/settings" [queryParams]="{ section: 'bank_evidence', account_id: current.id }"
                  title="Relay no coincide con el último saldo que informó el banco">
                  <relay-icon name="triangle-alert" />
                  <span>Saldo real más reciente en el banco: <span class="privacy-sensitive">{{ gap.amount }}</span>@if (gap.when) { ({{ gap.when }})}. Hace falta sincronizar.</span>
                </a>
              }
              @if (consolidationMark(); as mark) {
                <button type="button" class="consolidation-mark" [attr.data-tone]="mark.tone" (click)="curating.set(true)">
                  <relay-icon [name]="mark.tone === 'warning' ? 'triangle-alert' : 'badge-check'" /><span>{{ mark.label }}</span>
                </button>
              }
              @if (trend(); as change) {
                <p class="trend" [attr.data-tone]="change.tone">
                  <span class="privacy-sensitive">{{ change.value }}</span>
                  <span class="trend-percent">(<relay-icon [name]="change.icon" />{{ change.percent }})</span>
                  <span class="muted">vs. {{ comparison() }}</span>
                </p>
              }
            </div>
          }
          <div class="chart-controls">
          @if (portfolio()) {
            <div class="segmented segmented--small" role="radiogroup" aria-label="Vista del gráfico" relayTabIndicator>
              @for (option of chartViews; track option.value) {
                <button type="button" role="radio" [class.active]="chartView() === option.value" [attr.aria-checked]="chartView() === option.value"
                  (click)="chartView.set(option.value)">{{ option.label }}</button>
              }
            </div>
          }
          <div class="popover-anchor">
            <button type="button" class="button button--outline period-button" [attr.aria-expanded]="rangeOpen()" (click)="rangeOpen.set(!rangeOpen())">
              {{ rangeLabel() }}<relay-icon name="chevron-down" />
            </button>
            @if (rangeOpen()) {
              <div class="popover popover--menu popover--right" role="menu" animate.leave="motion-pop-out">
                @for (option of ranges; track option.value) {
                  <button type="button" role="menuitemradio" [attr.aria-checked]="range() === option.value" (click)="range.set(option.value); rangeOpen.set(false)">
                    {{ option.label }}
                    @if (range() === option.value) {
                      <relay-icon name="check" class="menu-check" />
                    }
                  </button>
                }
              </div>
              <div class="menu-scrim" (click)="rangeOpen.set(false)"></div>
            }
          </div>
          </div>
        </div>
        @if (performanceView()) {
          @if (performanceError(); as message) {
            <p class="alert alert--error" role="alert">{{ message }}</p>
          }
          @if (performancePoints(); as data) {
            <relay-balance-chart [points]="data" [currency]="current.currency" [tone]="returnTone()" [signed]="true" label="Evolución de la rentabilidad" />
          } @else {
            <p class="skeleton chart-skeleton"></p>
          }
          @if (performance(); as result) {
            <p class="performance-note muted">
              Valor <span class="privacy-sensitive">{{ money(result.closing_value, result.currency) }}</span>
              @if (hasOpening(result)) {
                − valor inicial <span class="privacy-sensitive">{{ money(result.opening_value, result.currency) }}</span>
              }
              − aportaciones netas <span class="privacy-sensitive">{{ money(result.net_contributions, result.currency) }}</span>.
              Excluye aportaciones y retiradas; incluye comisiones.
            </p>
          }
        } @else {
          @if (balanceError(); as message) {
            <p class="alert alert--error" role="alert">{{ message }}</p>
          }
          @if (points(); as data) {
            <relay-balance-chart [points]="data" [currency]="current.currency" [tone]="trend()?.tone ?? 'neutral'" />
          } @else {
            <p class="skeleton chart-skeleton"></p>
          }
        }
      </section>

      @if (tabs().length > 1) {
        <div class="tabs tabs--fit" role="tablist" relayTabIndicator>
          @for (option of tabs(); track option.value) {
            <button type="button" role="tab" class="tab" [class.active]="activeTab() === option.value" [attr.aria-selected]="activeTab() === option.value"
              (click)="tab.set(option.value)">{{ option.label }}</button>
          }
        </div>
      }

      @switch (activeTab()) {
        @case ('holdings') {
          @if (details(); as info) {
            <relay-account-holdings [account]="current" [details]="info" [cashCents]="cashCents()" (changed)="refresh()" />
          } @else {
            <p class="skeleton chart-skeleton"></p>
          }
        }
        @case ('trades') {
          @if (details(); as info) {
            <relay-account-trades [account]="current" [details]="info" (changed)="refresh()" />
          }
        }
        @case ('valuations') {
          @if (details(); as info) {
            <relay-account-valuations [account]="current" [details]="info" (changed)="refresh()" />
          }
        }
        @case ('loan') {
          <relay-loan-detail [id]="current.id" [embedded]="true" />
        }
        @default {
          <relay-transaction-list [accountId]="current.id" [portfolio]="portfolio()" />
        }
      }

      @if (editing()) {
        <relay-account-form animate.leave="motion-dialog-leave" [accountId]="current.id" (saved)="onSaved()" (closed)="editing.set(false)" />
      }
      @if (balances() && details(); as info) {
        <relay-account-valuations [account]="current" [details]="info" [asDialog]="true" [startWithNew]="balances() === 'new'"
          (changed)="refresh()" (dismissed)="balances.set(null)" />
      }
      @if (curating()) {
        <relay-account-curation [account]="current" (changed)="loadConsolidation(current.id)" (dismissed)="curating.set(false)" />
      }
      @if (sharing() && shareTarget(); as target) {
        <relay-account-share animate.leave="motion-dialog-leave" [account]="target" (changed)="refresh()" (closed)="sharing.set(false)" />
      }
      @if (confirming() === 'delete') {
        <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar la cuenta?" action="Eliminar cuenta" [phrase]="current.name" [busy]="busy()"
          [body]="'Se borrarán ' + current.name + ' y todos sus movimientos. Los saldos e informes se recalcularán.'"
          (confirmed)="remove()" (cancelled)="confirming.set(null)" />
      }
      @if (confirming() === 'unlink') {
        <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Desvincular del banco?" action="Desvincular" [busy]="busy()"
          [body]="'La cuenta dejará de sincronizarse con ' + (details()?.provider_name ?? 'el banco') + ' y pasará a actualizarse a mano. Conserva sus movimientos y podrás eliminarla después.'"
          (confirmed)="unlink()" (cancelled)="confirming.set(null)" />
      }
    } @else if (finance.accounts()) {
      <section class="card empty-state">
        <h1>No encontramos esta cuenta</h1>
        <p class="muted">Puede que no tengas acceso o que se haya eliminado.</p>
        <a class="button button--secondary" routerLink="/">Volver al inicio</a>
      </section>
    } @else {
      <p class="skeleton skeleton-title"></p>
      <p class="skeleton chart-skeleton"></p>
    }
  `,
})
export class AccountDetailPage {
  private readonly api = inject(Api);
  private readonly tx = inject(Transactions);
  private readonly accounts = inject(AccountsApi);
  private readonly admin = inject(SettingsAdminApi);
  private readonly evidence = inject(BankEvidenceApi);
  private readonly curation = inject(Curation);
  private readonly session = inject(Session);
  private readonly router = inject(Router);
  protected readonly finance = inject(Finance);
  readonly id = input.required<string>();
  protected readonly ranges = RANGES;
  protected readonly range = storedSignal<Range>('account-range', '30d');
  /** Chosen tab; null opens the account's first one. */
  protected readonly tab = signal<Tab | null>(null);
  /** Managed portfolios: the chart shows the value or its return (classic's chart_view). */
  protected readonly chartView = storedSignal<'value' | 'performance'>('portfolio-chart-view', 'value');
  protected readonly chartViews = [
    { value: 'value' as const, label: 'Valor' },
    { value: 'performance' as const, label: 'Rentabilidad' },
  ];
  protected readonly performance = signal<PortfolioPerformance | null>(null);
  protected readonly performanceError = signal<string | null>(null);
  /** Balance updates of a plain account, from the page menu: their list or a new one. */
  protected readonly balances = signal<'list' | 'new' | null>(null);
  protected readonly rangeOpen = signal(false);
  protected readonly menuOpen = signal(false);
  protected readonly points = signal<BalancePoint[] | null>(null);
  protected readonly balanceError = signal<string | null>(null);
  protected readonly loaded = signal<AccountWithDetails | null>(null);
  protected readonly details = computed(() => (this.loaded()?.id === this.id() ? this.loaded()!.details : null));
  protected readonly cashCents = computed(() => (this.loaded()?.id === this.id() ? (this.loaded()!.cash_balance_cents ?? null) : null));
  protected readonly editing = signal(false);
  protected readonly sharing = signal(false);
  protected readonly confirming = signal<'delete' | 'unlink' | null>(null);
  protected readonly busy = signal(false);
  protected readonly syncing = signal(false);
  protected readonly notice = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);

  protected readonly account = computed<Account | undefined>(() => this.finance.allAccounts().find((account) => account.id === this.id()));
  protected readonly managed = computed(() => this.finance.familyAccounts().some((account) => account.id === this.id()));
  protected readonly chartTitle = computed(() => CHART_TITLES[this.account()?.account_type ?? ''] ?? 'Saldo');
  protected readonly rangeLabel = computed(() => RANGES.find((option) => option.value === this.range())?.label ?? '');
  protected readonly comparison = computed(() => RANGES.find((option) => option.value === this.range())?.comparison ?? '');
  /** The bank's latest balance when it disagrees with Relay's (null: in step or no bank evidence). */
  protected readonly bankGap = signal<BankBalanceGap | null>(null);
  /** Consolidation points of the account, for the mark under the balance (null: none or not loaded). */
  private readonly consolidation = signal<ConsolidationList | null>(null);
  protected readonly consolidationMark = computed(() => {
    const headline = consolidationHeadline(this.consolidation());
    return headline.tone === 'none' ? null : headline;
  });
  protected readonly curating = signal(false);

  protected readonly balance = computed(() => {
    const account = this.account();
    return account ? formatMoney(account.balance_cents, account.currency) : '';
  });

  protected readonly tabs = computed(() => accountTabs(this.account()?.account_type, this.details()));
  protected readonly balanceMenu = computed(() => hasBalanceMenu(this.account()?.account_type, this.details()));
  /** As the valuations card: writers of a manual account that no contract manages. */
  protected readonly canAddBalance = computed(() => this.canEdit() && !!this.details() && !this.details()!.linked && !this.details()!.contract_managed);
  protected readonly portfolio = computed(() => !!this.details()?.managed_portfolio);
  protected readonly performanceView = computed(() => this.portfolio() && this.chartView() === 'performance');
  protected readonly performancePoints = computed(() => {
    const result = this.performance();
    return result ? result.series.map((point) => ({ date: point.date, cents: toCents(point.value, minorUnits(result.currency)) })) : null;
  });
  protected readonly returnTone = computed(() => {
    const value = Number(this.performance()?.profit_loss ?? 0);
    return value > 0 ? 'positive' : value < 0 ? 'negative' : 'neutral';
  });
  protected readonly returnIcon = computed(() => (this.returnTone() === 'positive' ? 'trending-up' : this.returnTone() === 'negative' ? 'trending-down' : 'minus'));
  protected readonly ratePercent = computed(() => {
    const rate = this.performance()?.rate;
    if (rate === null || rate === undefined) return null;
    const percent = Number(rate) * 100;
    return `${percent > 0 ? '+' : ''}${percent.toLocaleString('es-ES', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} %`;
  });
  /** Edit and imports: owner or full control (capabilities.write), as classic's menu. */
  protected readonly canEdit = computed(() => !!this.account()?.capabilities.write);
  protected readonly owned = computed(() => {
    const account = this.account();
    return !!account && !this.managed() && (!account.owner || account.owner.id === this.session.user()?.id);
  });
  protected readonly importType = computed(() => {
    const account = this.account();
    if (!account || !this.canEdit() || this.managed()) return null;
    if (this.details()?.supports_trades) return 'TradeImport';
    return account.account_type === 'crypto' ? null : 'TransactionImport';
  });
  protected readonly taxLabel = computed(() => {
    const value = this.details()?.tax_treatment;
    return value ? (INVESTMENT_TAX_TREATMENTS.find((option) => option.value === value)?.label ?? this.details()?.tax_treatment_label) : null;
  });
  protected readonly syncLabel = computed(() => (this.syncing() ? 'Sincronizando…' : this.details()?.linked ? 'Sincronizar con el banco' : 'Recalcular saldos'));
  protected readonly shareTarget = computed<ShareTarget | null>(() => {
    const account = this.account();
    if (!account) return null;
    return { id: account.id, name: account.name, owner_id: account.owner?.id ?? null, owner_name: account.owner?.name, my_share: this.details()?.my_share ?? null };
  });
  /** The chosen tab if this account has it, otherwise its first one. */
  protected readonly activeTab = computed(() =>
    this.tabs().some((option) => option.value === this.tab()) ? this.tab() : this.tabs()[0].value,
  );

  protected readonly trend = computed(() => {
    const points = this.points();
    const account = this.account();
    if (!points || points.length < 2 || !account) return null;
    const first = points[0].cents;
    const change = points.at(-1)!.cents - first;
    const percent = first ? (change / Math.abs(first)) * 100 : null;
    return {
      tone: trendTone(change, account.classification),
      value: formatMoney(change, account.currency, { sign: true }),
      icon: change === 0 ? 'minus' : change > 0 ? 'arrow-up' : 'arrow-down',
      percent: percent === null ? '—' : `${Math.abs(percent).toLocaleString('es-ES', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %`,
    };
  });

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    // The account name in the tab title and the breadcrumb.
    const title = inject(Title);
    effect(() => {
      const name = this.account()?.name;
      if (name) title.setTitle(`${name} · Relay`);
    });
    effect(() => {
      const id = this.id();
      const range = this.range();
      const currency = this.account()?.currency;
      this.tx.revision();
      if (!currency) return;
      untracked(() => void this.loadBalances(id, range, currency));
    });
    effect(() => {
      const account = this.account();
      this.tx.revision();
      if (!account) return;
      untracked(() => void this.loadBankGap(account));
    });
    effect(() => {
      const id = this.id();
      this.tx.revision();
      untracked(() => void this.loadConsolidation(id));
    });
    effect(() => {
      const id = this.id();
      const range = this.range();
      const show = this.performanceView();
      this.tx.revision();
      if (!show) return;
      untracked(() => void this.loadPerformance(id, range));
    });
    // Another account starts on its first tab.
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.tab.set(null);
        this.menuOpen.set(false);
        this.editing.set(false);
        this.sharing.set(false);
        this.balances.set(null);
        this.curating.set(false);
        this.consolidation.set(null);
        this.performance.set(null);
        this.confirming.set(null);
        this.notice.set(null);
        this.actionError.set(null);
        void this.loadDetails(id);
      });
    });
  }

  protected edit(): void {
    this.menuOpen.set(false);
    const account = this.account();
    // A loan's contract, rates and prepayments live on its loan page.
    if (account?.account_type === 'loan') void this.router.navigate(['/loans', account.id]);
    else this.editing.set(true);
  }

  protected onSaved(): void {
    this.editing.set(false);
    this.flash('Cuenta actualizada');
    void this.refresh();
  }

  /** Something changed the account: its row, its details and the chart. */
  async refresh(): Promise<void> {
    this.tx.revision.update((value) => value + 1);
    await Promise.all([this.finance.refresh(), this.loadDetails(this.id())]);
  }

  protected async sync(): Promise<void> {
    this.actionError.set(null);
    this.syncing.set(true);
    try {
      await this.accounts.recalculate(this.id());
      this.watchSync(this.id(), 0);
    } catch (err) {
      this.syncing.set(false);
      this.actionError.set(errorMessage(err));
    }
  }

  protected async remove(): Promise<void> {
    if (!(await this.run(() => this.admin.deleteAccount(this.id())))) return;
    await this.finance.refresh();
    void this.router.navigate(['/accounts']);
  }

  protected async unlink(): Promise<void> {
    if (await this.run(() => this.admin.unlinkAccount(this.id()))) {
      this.flash('Cuenta desvinculada del banco');
      void this.refresh();
    }
  }

  private async run(action: () => Promise<unknown>): Promise<boolean> {
    this.busy.set(true);
    this.actionError.set(null);
    try {
      await action();
      return true;
    } catch (err) {
      this.actionError.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(false);
      this.confirming.set(null);
    }
  }

  private flash(message: string): void {
    this.notice.set(message);
    setTimeout(() => {
      if (this.notice() === message) this.notice.set(null);
    }, 3500);
  }

  private readonly syncPoll = new PollTimer();

  /** Polls the account's sync (up to about two minutes), then refreshes the page. */
  private watchSync(id: string, attempt: number): void {
    this.syncPoll.schedule(async () => {
      if (id !== this.id()) return this.syncing.set(false);
      const state = await this.accounts.syncState(id).catch(() => null);
      if (!this.syncPoll.active) return;
      if (state?.syncing && attempt < 60) return this.watchSync(id, attempt + 1);
      this.syncing.set(false);
      if (state?.latest?.status === 'failed') this.actionError.set('La sincronización ha fallado. Revisa el detalle en Ajustes › Conexiones y sistema.');
      else this.flash(state?.syncing ? 'La sincronización sigue en segundo plano' : 'Saldos actualizados');
      void this.refresh();
    }, 2000);
  }

  private consolidationRequest = 0;

  /** Optional mark: without consolidations (or access) the card just shows the balance. */
  protected async loadConsolidation(id: string): Promise<void> {
    const request = ++this.consolidationRequest;
    try {
      const list = await this.curation.consolidations(id);
      if (request === this.consolidationRequest) this.consolidation.set(list);
    } catch {
      if (request === this.consolidationRequest) this.consolidation.set(null);
    }
  }

  private bankGapRequest = 0;

  private async loadBankGap(account: Account): Promise<void> {
    const request = ++this.bankGapRequest;
    try {
      const [linked] = await this.evidence.sources({ account_id: account.id });
      const source = linked ? await this.evidence.source(linked.id) : null;
      if (request === this.bankGapRequest) this.bankGap.set(source ? bankBalanceGap(account, source) : null);
    } catch {
      // Optional hint: without access to the evidence the card just shows Relay's balance.
      if (request === this.bankGapRequest) this.bankGap.set(null);
    }
  }

  private async loadDetails(id: string): Promise<void> {
    try {
      const account = await this.accounts.details(id);
      if (id === this.id()) {
        this.loaded.set(account);
        if (account.details.syncing && !this.syncing()) {
          this.syncing.set(true);
          this.watchSync(id, 0);
        }
      }
    } catch {
      // The page still works from the list row; the extra tabs and actions wait for the details.
    }
  }

  protected money(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency);
  }

  protected signedMoney(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency, { sign: true });
  }

  protected hasOpening(result: PortfolioPerformance): boolean {
    return Number(result.opening_value) !== 0;
  }

  private performanceRequest = 0;

  private async loadPerformance(id: string, range: Range): Promise<void> {
    const request = ++this.performanceRequest;
    this.performanceError.set(null);
    try {
      const result = await this.accounts.performance(id, rangeStart(range));
      if (request === this.performanceRequest) this.performance.set(result);
    } catch (err) {
      if (request === this.performanceRequest) this.performanceError.set(errorMessage(err));
    }
  }

  private loading = 0;

  private async loadBalances(id: string, range: Range, currency: string): Promise<void> {
    const request = ++this.loading;
    this.balanceError.set(null);
    try {
      const rows = await fetchBalances(this.api, { account_id: id, start_date: rangeStart(range), currency });
      if (request !== this.loading) return;
      const points: BalancePoint[] = rows.map((row) => ({ date: row.date, cents: row.balance_cents }));
      // Balances start at the account's opening anchor, often well before its first movement:
      // «Todo» starts where this account's own history does.
      this.points.set(range === 'all' ? trimLeadingFlat(points) : points);
    } catch (err) {
      if (request === this.loading) this.balanceError.set(errorMessage(err));
    }
  }

}
