import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import { ACCOUNT_TYPE_STYLE, Finance, type MoneyValue, groupTotal } from '../core/finance';
import { dayLabel, formatMoney, isoDate, minorUnits } from '../core/format';
import { type FinancialOverview, Overview, percentChange } from '../core/overview';
import {
  type AgendaOccurrence,
  FREQUENCY_LABELS,
  type NetWorthSeries,
  Planning,
  type ScheduledPayment,
  isOpen,
  monthStart,
  toCents,
} from '../core/planning';
import { Reports, type SpendingTrend } from '../core/reports';
import { storedSignal } from '../core/prefs';
import { Session } from '../core/session';
import { type Transaction, Transactions } from '../core/transactions';
import { type BalancePoint, BalanceChart, trimLeadingFlat } from '../shared/balance-chart';
import { Icon } from '../shared/icon';
import { CategoryPill, TransactionAvatar, operationOf } from '../shared/pills';
import { ReportSpendingTrend } from '../shared/report-charts';
import { type DrawerResult, TransactionDrawer } from '../shared/transaction-drawer';
import { trendTone } from './account-detail';
import { TabIndicator } from '../shared/tab-indicator';
import { SettingsApi } from '../core/settings';
import { type ArrangeItem, type ArrangeResult, SectionArranger } from '../shared/section-arranger';
import { SectionLayout } from '../shared/section-order';
import { DEFAULT_HOME_ORDER, HOME_WIDGETS, type HomeWidgetKey, fullRowWidgets } from './home-layout';

type Range = '1m' | '3m' | '6m' | 'ytd' | '1y' | '3y' | '5y' | 'all';

/** Net worth chart periods; `days: null` is this year and `all` starts at the first record. */
const RANGES: { value: Range; label: string; days: number | null; caption: string }[] = [
  { value: '1m', label: '1M', days: 30, caption: 'últimos 30 días' },
  { value: '3m', label: '3M', days: 90, caption: 'últimos 3 meses' },
  { value: '6m', label: '6M', days: 182, caption: 'últimos 6 meses' },
  { value: 'ytd', label: 'Año', days: null, caption: 'este año' },
  { value: '1y', label: '1A', days: 365, caption: 'último año' },
  { value: '3y', label: '3A', days: 1096, caption: 'últimos 3 años' },
  { value: '5y', label: '5A', days: 1826, caption: 'últimos 5 años' },
  // get_net_worth_series reaches back at most 3660 days.
  { value: 'all', label: 'Todo', days: 3650, caption: 'desde el inicio' },
];

const shortMonth = new Intl.DateTimeFormat('es-ES', { month: 'short' });

interface Upcoming {
  key: string;
  date: string;
  title: string;
  type: ScheduledPayment['payment_type'];
  frequency: string;
  amount: string;
  overdue: boolean;
  merchantId: string | null;
  categoryId: string | null;
}

/** Upcoming open agenda items from `today`, oldest first (overdue ones included). */
export function upcomingItems(
  occurrences: readonly AgendaOccurrence[],
  payments: ReadonlyMap<string, ScheduledPayment>,
  today: string,
  limit = 6,
): Upcoming[] {
  return occurrences
    .filter((occurrence) => isOpen(occurrence.status))
    .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date))
    .slice(0, limit)
    .map((occurrence) => {
      const payment = payments.get(occurrence.scheduled_payment_id);
      const type = payment?.payment_type ?? 'expense';
      const cents = Math.abs(toCents(occurrence.amount, minorUnits(occurrence.currency)));
      const signed = type === 'income' ? cents : type === 'transfer' ? cents : -cents;
      return {
        key: `${occurrence.scheduled_payment_id}:${occurrence.scheduled_date}`,
        date: occurrence.scheduled_date,
        title: payment?.title ?? 'Programación',
        type,
        frequency: FREQUENCY_LABELS[payment?.frequency ?? ''] ?? '',
        amount: formatMoney(signed, occurrence.currency, { sign: type !== 'transfer' }),
        overdue: occurrence.scheduled_date < today,
        merchantId: payment?.merchant_id ?? null,
        categoryId: payment?.category_id ?? null,
      };
    });
}

/** A cash income or expense, not a valuation of a portfolio or interest posted by a loan. */
export function isRealMovement(transaction: Pick<Transaction, 'kind' | 'native_operation' | 'transfer'>): boolean {
  return !transaction.transfer && !transaction.native_operation && !['investment_value_adjustment', 'loan_interest'].includes(transaction.kind);
}

@Component({
  selector: 'relay-home',
  imports: [NgTemplateOutlet, RouterLink, SectionArranger, Icon, BalanceChart, CategoryPill, TransactionAvatar, ReportSpendingTrend, TransactionDrawer, TabIndicator],
  template: `
    <header class="page-header">
      <div>
        <h1>{{ greeting() }}</h1>
        <p class="muted home-today">{{ today }}</p>
      </div>
      <div class="home-actions">
        <button type="button" class="button button--outline" [attr.aria-pressed]="arranging()" aria-label="Personalizar el inicio"
          title="Ordenar, mostrar u ocultar los bloques del inicio" (click)="arranging.set(!arranging())"><relay-icon name="layout-grid" /><span class="home-hide-sm">Personalizar</span></button>
        <a routerLink="/transactions" class="button button--outline"><relay-icon name="credit-card" />Transacciones</a>
        <button type="button" class="button button--primary" (click)="editing.set('new')"><relay-icon name="plus" />Nueva</button>
      </div>
    </header>

    @if (layoutError(); as error) {
      <p class="alert alert--error" role="alert">{{ error }}</p>
    }
    @if (finance.error(); as error) {
      <p class="alert alert--error" role="alert">{{ message(error) }}</p>
    }

    @if (arranging()) {
      <relay-section-arranger heading="Personalizar el inicio" [items]="arrangeItems()" [defaults]="defaultOrder" [hidden]="hiddenWidgets()"
        [allowHide]="true" [saving]="savingLayout()" (saved)="saveLayout($event)" (cancelled)="arranging.set(false)" />
    } @else {
      <div class="home-grid">
        @for (key of visibleWidgets(); track key) {
          <div class="home-slot" [class.home-slot--full]="fullRow().has(key)">
            @switch (key) {
              @case ('networth') { <ng-container [ngTemplateOutlet]="networthWidget" /> }
              @case ('kpis') { <ng-container [ngTemplateOutlet]="kpisWidget" /> }
              @case ('pace') { <ng-container [ngTemplateOutlet]="paceWidget" /> }
              @case ('categories') { <ng-container [ngTemplateOutlet]="categoriesWidget" /> }
              @case ('upcoming') { <ng-container [ngTemplateOutlet]="upcomingWidget" /> }
              @case ('distribution') { <ng-container [ngTemplateOutlet]="distributionWidget" /> }
              @case ('months') { <ng-container [ngTemplateOutlet]="monthsWidget" /> }
              @case ('portfolio') { <ng-container [ngTemplateOutlet]="portfolioWidget" /> }
              @case ('activity') { <ng-container [ngTemplateOutlet]="activityWidget" /> }
            }
          </div>
        } @empty {
          <p class="muted home-empty-layout">Has ocultado todos los bloques. Pulsa «Personalizar» para mostrarlos.</p>
        }
      </div>
    }

    <ng-template #networthWidget>
    <section class="card chart-card">
      <div class="chart-card-top">
        <div>
          <p class="chart-title">Patrimonio neto</p>
          @if (finance.balanceSheet(); as sheet) {
            <p class="chart-value privacy-sensitive">{{ money(sheet.net_worth) }}</p>
            @if (trend(); as change) {
              <p class="trend" [attr.data-tone]="change.tone">
                <span class="privacy-sensitive">{{ change.value }}</span>
                <span class="trend-percent">(<relay-icon [name]="change.icon" />{{ change.percent }})</span>
                <span class="muted">{{ rangeCaption() }}</span>
              </p>
            }
          } @else {
            <p class="chart-value skeleton skeleton-inline"></p>
          }
        </div>
        <div class="home-chart-side">
          <div class="segmented segmented--small" role="radiogroup" aria-label="Periodo del gráfico" relayTabIndicator>
            @for (option of ranges; track option.value) {
              <button type="button" role="radio" [class.active]="range() === option.value" [attr.aria-checked]="range() === option.value"
                (click)="range.set(option.value)">{{ option.label }}</button>
            }
          </div>
        </div>
      </div>
      @if (series(); as data) {
        <relay-balance-chart [points]="data.points" [currency]="data.currency" [tone]="trend()?.tone ?? 'neutral'" />
      } @else {
        <p class="skeleton chart-skeleton"></p>
      }
    </section>
    </ng-template>

    <ng-template #kpisWidget>
    <div class="home-kpis">
      @if (overview(); as data) {
        <section class="card home-kpi">
          <span class="home-kpi-icon home-kpi-icon--income"><relay-icon name="arrow-down-left" /></span>
          <p class="label">Ingresos del mes</p>
          <p class="home-kpi-value privacy-sensitive">{{ amount(data.current_month.income.amount, data.currency) }}</p>
          @if (change(data.current_month.income_change_percent); as delta) {
            <p class="home-delta" [attr.data-tone]="delta.direction === 'up' ? 'positive' : delta.direction === 'down' ? 'negative' : 'neutral'">
              {{ delta.text }} <span class="muted">vs. mes anterior</span>
            </p>
          }
        </section>
        <section class="card home-kpi">
          <span class="home-kpi-icon home-kpi-icon--expense"><relay-icon name="arrow-up-right" /></span>
          <p class="label">Gastos del mes</p>
          <p class="home-kpi-value privacy-sensitive">{{ amount(data.current_month.expenses.amount, data.currency) }}</p>
          @if (change(data.current_month.expense_change_percent); as delta) {
            <p class="home-delta" [attr.data-tone]="delta.direction === 'up' ? 'negative' : delta.direction === 'down' ? 'positive' : 'neutral'">
              {{ delta.text }} <span class="muted">vs. mes anterior</span>
            </p>
          }
        </section>
        <section class="card home-kpi">
          <span class="home-kpi-icon home-kpi-icon--savings"><relay-icon name="piggy-bank" /></span>
          <p class="label">Ahorro neto</p>
          <p class="home-kpi-value privacy-sensitive" [class.amount--debt]="Number(data.current_month.net_savings.amount) < 0">
            {{ amount(data.current_month.net_savings.amount, data.currency) }}
          </p>
          <p class="home-delta muted">Ingresos menos gastos</p>
        </section>
        <section class="card home-kpi">
          <span class="home-kpi-icon home-kpi-icon--rate"><relay-icon name="percent" /></span>
          <p class="label">Tasa de ahorro</p>
          <p class="home-kpi-value">{{ rate(data.current_month.savings_rate) }}</p>
          <span class="progress progress--thin" aria-hidden="true">
            <span [style.width.%]="clamp(data.current_month.savings_rate)"></span>
          </span>
        </section>
      } @else {
        @for (tile of [1, 2, 3, 4]; track tile) {
          <section class="card home-kpi"><p class="skeleton skeleton-line"></p><p class="skeleton skeleton-title"></p></section>
        }
      }
    </div>
    </ng-template>

    <ng-template #paceWidget>
      <section class="card">
        <header class="card-header">
          <h2>Ritmo de gasto</h2>
          <a routerLink="/reports" class="link small">Informes <relay-icon name="arrow-right" /></a>
        </header>
        @if (spending(); as trend) {
          <div class="home-pace">
            <div>
              <p class="label">Este mes</p>
              <p class="home-pace-value privacy-sensitive">{{ amount(trend.current_total, trend.currency) }}</p>
            </div>
            <div>
              <p class="label">Mes anterior, mismo día</p>
              <p class="home-pace-value home-pace-value--muted privacy-sensitive">{{ amount(trend.comparison_total, trend.currency) }}</p>
            </div>
            <span class="home-badge" [attr.data-tone]="Number(trend.delta) > 0 ? 'negative' : 'positive'">
              <relay-icon [name]="Number(trend.delta) > 0 ? 'trending-up' : 'trending-down'" />
              <span class="privacy-sensitive">{{ amount(abs(trend.delta), trend.currency) }}</span>
              {{ Number(trend.delta) > 0 ? 'más' : 'menos' }}
            </span>
          </div>
          <relay-report-spending-trend [current]="trend.current" [previous]="trend.previous" [currency]="trend.currency" />
          <p class="legend">
            <span class="legend-item legend-item--expense">Este mes</span>
            <span class="legend-item home-legend-previous">Mes anterior</span>
          </p>
        } @else if (spendingError()) {
          <p class="muted small">No se pudo calcular el ritmo de gasto.</p>
        } @else {
          <p class="skeleton chart-skeleton"></p>
        }
      </section>
    </ng-template>

    <ng-template #categoriesWidget>
      <section class="card">
        <header class="card-header">
          <h2>En qué gastas</h2>
          <span class="muted small">Este mes</span>
        </header>
        @if (overview(); as data) {
          @if (topCategories().length) {
            <div class="home-stack" aria-hidden="true">
              @for (row of topCategories(); track row.name) {
                <span [style.width.%]="row.weight" [style.--tone]="row.color"></span>
              }
            </div>
            <ul class="home-categories">
              @for (row of topCategories(); track row.name) {
                <li>
                  <span class="home-category-icon" [style.--tone]="row.color"><relay-icon [name]="row.icon" /></span>
                  <span class="home-category-name truncate">{{ row.name }}</span>
                  <span class="muted small">{{ row.percent }}</span>
                  <strong class="privacy-sensitive">{{ amount(row.amount, data.currency) }}</strong>
                </li>
              }
            </ul>
          } @else {
            <p class="muted">Aún no hay gastos este mes.</p>
          }
        } @else {
          @for (row of [1, 2, 3, 4]; track row) {
            <p class="skeleton skeleton-row"></p>
          }
        }
      </section>
    </ng-template>

    <ng-template #upcomingWidget>
      <section class="card">
        <header class="card-header">
          <h2>Próximos movimientos</h2>
          <a routerLink="/agenda" class="link small">Agenda <relay-icon name="arrow-right" /></a>
        </header>
        @if (overview()?.agenda; as agenda) {
          <div class="home-agenda-summary">
            <span><strong>{{ agenda.pending_count }}</strong> pendientes</span>
            <span class="muted">·</span>
            <span>Por pagar este mes: <strong class="privacy-sensitive">{{ totals(agenda.remaining_expenses) }}</strong></span>
          </div>
        }
        @if (upcoming(); as items) {
          <ul class="home-upcoming">
            @for (item of items; track item.key) {
              <li>
                <span class="home-date" [class.home-date--overdue]="item.overdue">
                  <strong>{{ dayNumber(item.date) }}</strong><small>{{ monthShort(item.date) }}</small>
                </span>
                @if (upcomingLook(item); as look) {
                  @if (look.logo) {
                    <img class="home-up-avatar home-up-logo" [src]="look.logo" alt="" loading="lazy" />
                  } @else {
                    <span class="home-up-avatar" [style.--tone]="look.color" aria-hidden="true"><relay-icon [name]="look.icon" /></span>
                  }
                }
                <span class="home-upcoming-text">
                  <span class="truncate">{{ item.title }}</span>
                  <small class="muted">{{ item.overdue ? 'Vencido' : relative(item.date) }}{{ item.frequency ? ' · ' + item.frequency : '' }}</small>
                </span>
                <span class="amount privacy-sensitive" [class.amount--income]="item.type === 'income'">{{ item.amount }}</span>
              </li>
            } @empty {
              <li class="muted home-empty"><relay-icon name="calendar-check" />Nada pendiente en las próximas semanas.</li>
            }
          </ul>
        } @else {
          @for (row of [1, 2, 3]; track row) {
            <p class="skeleton skeleton-row"></p>
          }
        }
      </section>
    </ng-template>

    <ng-template #distributionWidget>
      <section class="card">
        <header class="card-header">
          <h2>Distribución del patrimonio</h2>
          <a routerLink="/accounts" class="link small">Cuentas <relay-icon name="arrow-right" /></a>
        </header>
        @if (distribution(); as data) {
          @for (side of data; track side.label) {
            <div class="home-dist">
              <p class="home-dist-head">
                <span class="label">{{ side.label }}</span>
                <strong class="privacy-sensitive">{{ cents(side.total, side.currency) }}</strong>
              </p>
              <div class="home-stack" aria-hidden="true">
                @for (row of side.rows; track row.type) {
                  <span [style.width.%]="row.weight" [style.--tone]="row.color"></span>
                }
              </div>
              <ul class="home-dist-rows">
                @for (row of side.rows; track row.type) {
                  <li>
                    <span class="home-dot" [style.--tone]="row.color"></span>
                    <span class="truncate">{{ row.label }}</span>
                    <span class="muted small">{{ row.percent }}</span>
                    <span class="privacy-sensitive">{{ cents(row.total, side.currency) }}</span>
                  </li>
                }
              </ul>
            </div>
          }
        } @else {
          @for (row of [1, 2, 3]; track row) {
            <p class="skeleton skeleton-row"></p>
          }
        }
      </section>
    </ng-template>

    <ng-template #monthsWidget>
      <section class="card">
        <header class="card-header">
          <h2>Últimos meses</h2>
          <span class="legend">
            <span class="legend-item legend-item--income">Ingresos</span>
            <span class="legend-item legend-item--expense">Gastos</span>
          </span>
        </header>
        @if (months(); as rows) {
          <div class="home-months">
            @for (row of rows; track row.month) {
              <div class="home-month" [title]="row.title">
                <div class="home-month-bars">
                  <span class="bar bar--income" [style.height.%]="row.income"></span>
                  <span class="bar bar--expense" [style.height.%]="row.expenses"></span>
                </div>
                <span class="bar-label">{{ row.label }}</span>
                <span class="home-month-net privacy-sensitive" [class.amount--income]="row.net > 0" [class.amount--debt]="row.net < 0">{{ row.netLabel }}</span>
              </div>
            }
          </div>
        } @else {
          <p class="skeleton chart-skeleton"></p>
        }
      </section>
    </ng-template>

    <ng-template #portfolioWidget>
      <section class="card">
        <header class="card-header">
          <h2>Hogar e inversiones</h2>
        </header>
        @if (overview(); as data) {
          <ul class="home-list">
            @for (household of data.households; track household.account_id) {
              <li>
                <span class="home-category-icon home-tone-household"><relay-icon name="users" /></span>
                <span class="home-upcoming-text">
                  <a [routerLink]="['/household']" class="truncate">{{ household.account_name }}</a>
                  <small class="muted">Tu parte: <span class="privacy-sensitive">{{ amount(household.my_share, household.currency) }}</span>
                    · aportado <span class="privacy-sensitive">{{ amount(household.contributed, household.currency) }}</span></small>
                </span>
                <span class="amount privacy-sensitive" [class.amount--debt]="Number(household.balance) < 0"
                  [class.amount--income]="Number(household.balance) > 0">{{ signedAmount(household.balance, household.currency) }}</span>
              </li>
            }
            @if (data.investments && Number(data.investments.portfolio_value.amount) > 0) {
              <li>
                <span class="home-category-icon home-tone-investment"><relay-icon name="chart-line" /></span>
                <span class="home-upcoming-text">
                  <a routerLink="/investments">Cartera de inversión</a>
                  <small class="muted">Plusvalías latentes:
                    <span class="privacy-sensitive">{{ amount(data.investments.unrealized_gains.amount, data.investments.unrealized_gains.currency) }}</span></small>
                </span>
                <span class="amount privacy-sensitive">{{ amount(data.investments.portfolio_value.amount, data.investments.portfolio_value.currency) }}</span>
              </li>
            }
            @if (!data.households.length && !(data.investments && Number(data.investments.portfolio_value.amount) > 0)) {
              <li class="muted home-empty">Sin cuentas de hogar ni inversiones.</li>
            }
          </ul>
        } @else {
          @for (row of [1, 2]; track row) {
            <p class="skeleton skeleton-row"></p>
          }
        }
      </section>
    </ng-template>

    <ng-template #activityWidget>
    <section class="card feed">
      <header class="feed-header">
        <h2>Actividad reciente</h2>
        <a routerLink="/transactions" class="link">Ver todas <relay-icon name="arrow-right" /></a>
      </header>
      <div class="feed-rows">
        @for (transaction of recent(); track transaction.id) {
          <button type="button" class="feed-row feed-row--compact" (click)="editing.set(transaction)">
            <span class="col-name feed-name">
              <relay-transaction-avatar [transaction]="transaction" />
              <span class="feed-text">
                <span class="feed-title truncate">{{ transaction.name }}</span>
                <span class="feed-subtitle">{{ label(transaction.date) }} · {{ transaction.account.name }}</span>
              </span>
            </span>
            <span class="col-category"><relay-category-pill [category]="transaction.category" [transfer]="!!transaction.transfer" [operation]="operationOf(transaction)" /></span>
            <span class="col-amount amount privacy-sensitive" [class.amount--income]="transaction.signed_amount_cents > 0"
              [class.amount--expense]="transaction.signed_amount_cents < 0">{{ signed(transaction) }}</span>
          </button>
        } @empty {
          @for (row of [1, 2, 3, 4]; track row) {
            <p class="skeleton skeleton-row"></p>
          }
        }
      </div>
    </section>
    </ng-template>

    @if (editing(); as current) {
      <relay-transaction-drawer [transaction]="current === 'new' ? null : current" (changed)="onChanged($event)" (closed)="editing.set(null)" />
    }
  `,
  styles: `
    .home-today::first-letter { text-transform: uppercase; }
    .home-actions { display: flex; gap: 8px; }
    .home-chart-side { display: flex; flex-direction: column; align-items: flex-end; gap: 12px; }
    .home-kpis { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
    .home-kpi { position: relative; gap: 4px; }
    .home-kpi-icon {
      --tone: var(--text-secondary);
      position: absolute; top: 14px; right: 14px; display: grid; place-items: center; width: 32px; height: 32px;
      border-radius: 10px; color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent);
    }
    .home-kpi-icon .icon { width: 16px; height: 16px; }
    .home-kpi-icon--income { --tone: var(--amount-in); }
    .home-kpi-icon--expense { --tone: var(--amount-out); }
    .home-kpi-icon--savings { --tone: var(--color-indigo-500); }
    .home-kpi-icon--rate { --tone: var(--color-violet-500); }
    .home-kpi-value { font-size: 22px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
    .home-delta { font-size: 12px; font-weight: var(--font-weight-medium); }
    .home-delta[data-tone='positive'], .home-badge[data-tone='positive'] { color: var(--amount-in); }
    .home-delta[data-tone='negative'], .home-badge[data-tone='negative'] { color: var(--amount-out); }
    .home-kpi .progress { margin-top: 6px; }
    /* One wide column; two only when the page has real room (container width, not viewport). */
    :host { display: flex; flex-direction: column; gap: 16px; container-type: inline-size; }
    .home-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
    .home-slot { display: grid; min-width: 0; }
    .home-slot--full { grid-column: 1 / -1; }
    .home-empty-layout { grid-column: 1 / -1; padding: 24px; text-align: center; }
    .home-pace { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 24px; }
    .home-pace-value { font-size: 20px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .home-pace-value--muted { color: var(--text-secondary); }
    .home-badge {
      display: inline-flex; align-items: center; gap: 4px; margin-left: auto; padding: 4px 10px; border-radius: 999px;
      font-size: 12px; font-weight: var(--font-weight-medium); background-color: color-mix(in oklab, currentColor 10%, transparent);
    }
    .home-badge .icon { width: 14px; height: 14px; }
    .home-legend-previous::before { background-color: var(--text-subdued) !important; }
    .home-stack { display: flex; gap: 2px; height: 10px; overflow: hidden; border-radius: 999px; background-color: var(--color-surface-inset); }
    .home-stack span { min-width: 3px; background-color: var(--tone); }
    .home-categories, .home-upcoming, .home-dist-rows, .home-list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
    .home-categories li, .home-dist-rows li {
      display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; gap: 10px; padding: 7px 0;
      border-top: 1px solid var(--divider); font-size: 14px;
    }
    .home-categories li:first-child, .home-dist-rows li:first-child { border-top: 0; }
    .home-category-icon {
      --tone: var(--text-secondary);
      display: grid; place-items: center; flex-shrink: 0; width: 30px; height: 30px; border-radius: 999px;
      color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent);
    }
    .home-category-icon .icon { width: 16px; height: 16px; }
    .home-tone-household { --tone: var(--color-indigo-500); }
    .home-tone-investment { --tone: var(--color-blue-500); }
    .home-agenda-summary { display: flex; flex-wrap: wrap; gap: 6px; font-size: 13px; color: var(--text-secondary); }
    .home-agenda-summary strong { color: var(--text-primary); }
    .home-upcoming li, .home-list li {
      display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 8px 0;
      border-top: 1px solid var(--divider);
    }
    .home-upcoming li:first-child, .home-list li:first-child { border-top: 0; }
    .home-upcoming li { grid-template-columns: auto auto minmax(0, 1fr) auto; }
    .home-up-avatar {
      --tone: var(--text-secondary);
      display: grid; place-items: center; width: 30px; height: 30px; border-radius: 999px;
      color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent);
    }
    .home-up-avatar .icon { width: 15px; height: 15px; }
    .home-up-logo { object-fit: cover; background-color: var(--color-white); }
    .home-date {
      display: flex; flex-direction: column; align-items: center; justify-content: center; width: 40px; height: 40px;
      border-radius: 10px; line-height: 1; background-color: var(--color-surface-inset);
    }
    .home-date strong { font-size: 15px; }
    .home-date small { font-size: 10px; text-transform: uppercase; color: var(--text-secondary); }
    .home-date--overdue { color: var(--amount-out); background-color: color-mix(in oklab, var(--amount-out) 10%, transparent); }
    .home-upcoming-text { display: flex; flex-direction: column; min-width: 0; font-weight: var(--font-weight-medium); }
    .home-upcoming-text a:hover { text-decoration: underline; }
    .home-upcoming-text small { font-weight: normal; }
    .home-empty { display: flex !important; gap: 8px; align-items: center; }
    .home-empty .icon { width: 16px; height: 16px; }
    .home-dist { display: flex; flex-direction: column; gap: 8px; }
    .home-dist + .home-dist { margin-top: 8px; }
    .home-dist-head { display: flex; justify-content: space-between; align-items: baseline; }
    .home-dot { width: 10px; height: 10px; border-radius: 999px; background-color: var(--tone); }
    .home-months { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; align-items: end; }
    .home-month { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; }
    .home-month-bars { display: flex; align-items: flex-end; gap: 3px; height: 120px; }
    .home-month-bars .bar { width: 12px; min-height: 2px; border-radius: 4px 4px 0 0; }
    .home-month-net { font-size: 11px; font-weight: var(--font-weight-medium); white-space: nowrap; }
    .feed-row--compact { grid-template-columns: minmax(0, 8fr) minmax(0, 3fr) minmax(0, 2fr); }
    @container (min-width: 480px) { .home-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @container (min-width: 860px) { .home-kpis { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
    @container (min-width: 1180px) { .home-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @container (max-width: 1100px) { .home-hide-sm { display: none; } }
    @container (max-width: 560px) {
      .home-actions .button--outline { display: none; }
      .home-chart-side { align-items: flex-start; }
    }
    .home-chart-side .segmented { flex-wrap: wrap; justify-content: flex-end; }
  `,
})
export class HomePage {
  protected readonly operationOf = operationOf;
  protected readonly finance = inject(Finance);
  private readonly session = inject(Session);
  private readonly planning = inject(Planning);
  private readonly reports = inject(Reports);
  private readonly overviewApi = inject(Overview);
  private readonly tx = inject(Transactions);
  private readonly settings = inject(SettingsApi);
  protected readonly Number = Number;
  /** Widget order and hidden widgets: a per-user preference. */
  private readonly layout = new SectionLayout<HomeWidgetKey>('home-layout', DEFAULT_HOME_ORDER);
  protected readonly defaultOrder = DEFAULT_HOME_ORDER;
  protected readonly arranging = signal(false);
  protected readonly savingLayout = signal(false);
  protected readonly layoutError = signal<string | null>(null);
  protected readonly visibleWidgets = computed(() => this.layout.order().filter((key) => !this.layout.isHidden(key)));
  protected readonly hiddenWidgets = computed(() => [...this.layout.hidden()]);
  protected readonly fullRow = computed(() => fullRowWidgets(this.visibleWidgets()));
  protected readonly arrangeItems = computed<ArrangeItem[]>(() => {
    const meta = new Map(HOME_WIDGETS.map((widget) => [widget.key, widget]));
    return this.layout.order().map((key) => meta.get(key)!);
  });
  protected readonly message = errorMessage;
  protected readonly ranges = RANGES;
  protected readonly range = storedSignal<Range>('home-networth-range', '1m');
  protected readonly series = signal<{ points: BalancePoint[]; currency: string } | null>(null);
  protected readonly recent = signal<Transaction[]>([]);
  protected readonly overview = signal<FinancialOverview | null>(null);
  protected readonly spending = signal<SpendingTrend | null>(null);
  protected readonly spendingError = signal(false);
  protected readonly upcoming = signal<Upcoming[] | null>(null);
  protected readonly editing = signal<Transaction | 'new' | null>(null);
  protected readonly today = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  protected readonly rangeCaption = computed(() => RANGES.find((item) => item.value === this.range())?.caption ?? '');

  protected readonly greeting = computed(() => {
    const hour = new Date().getHours();
    const salute = hour < 6 ? 'Buenas noches' : hour < 13 ? 'Buenos días' : hour < 21 ? 'Buenas tardes' : 'Buenas noches';
    const name = this.session.user()?.first_name;
    return name ? `${salute}, ${name}` : salute;
  });

  protected readonly trend = computed(() => {
    const data = this.series();
    if (!data || data.points.length < 2) return null;
    const first = data.points[0].cents;
    const change = data.points.at(-1)!.cents - first;
    const percent = first ? Math.abs((change / Math.abs(first)) * 100) : null;
    return {
      tone: trendTone(change, 'asset'),
      value: formatMoney(change, data.currency, { sign: true }),
      icon: change === 0 ? 'minus' : change > 0 ? 'arrow-up' : 'arrow-down',
      percent: percent === null ? '—' : `${percent.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`,
    };
  });

  protected readonly topCategories = computed(() => {
    const data = this.overview();
    if (!data) return [];
    const categories = this.tx.categories();
    return data.top_expense_categories.slice(0, 6).map((row) => {
      const category = categories.find((item) => item.id === row.category_id);
      const weight = Number(row.weight);
      return {
        name: row.name,
        amount: row.amount,
        weight,
        percent: `${weight.toLocaleString('es-ES', { maximumFractionDigits: 0 })} %`,
        color: category?.color || '#737373',
        icon: category?.icon || 'shapes',
      };
    });
  });

  protected readonly distribution = computed(() => {
    const sheet = this.finance.balanceSheet();
    if (!sheet || !this.finance.accounts()) return null;
    const currency = sheet.currency;
    const sides = (['asset', 'liability'] as const).map((classification) => {
      const rows = this.finance
        .groups()
        .filter((group) => group.classification === classification)
        .map((group) => ({
          type: group.type,
          label: group.label,
          total: Math.abs(groupTotal(group, currency)),
          color: ACCOUNT_TYPE_STYLE[group.type]?.color ?? '#737373',
        }))
        .filter((row) => row.total > 0);
      const total = rows.reduce((sum, row) => sum + row.total, 0);
      return {
        label: classification === 'asset' ? 'Activos' : 'Deudas',
        currency,
        total,
        rows: rows.map((row) => ({
          ...row,
          weight: total ? (row.total / total) * 100 : 0,
          percent: `${(total ? (row.total / total) * 100 : 0).toLocaleString('es-ES', { maximumFractionDigits: 0 })} %`,
        })),
      };
    });
    return sides.filter((side) => side.rows.length);
  });

  protected readonly months = computed(() => {
    const data = this.overview();
    if (!data) return null;
    const rows = data.recent_months.slice(-6);
    const max = Math.max(1, ...rows.flatMap((row) => [Number(row.income), Number(row.expenses)]));
    return rows.map((row) => {
      const [year, month] = row.month.split('-').map(Number);
      const date = new Date(year, month - 1, 1);
      const net = Number(row.net_savings);
      const netLabel = formatMoney(toCents(row.net_savings, minorUnits(data.currency)), data.currency, { sign: true });
      return {
        month: row.month,
        label: shortMonth.format(date).replace('.', ''),
        income: (Number(row.income) / max) * 100,
        expenses: (Number(row.expenses) / max) * 100,
        net,
        netLabel: netLabel.replace(/,\d+(?=\s)/, ''),
        title: `${row.month.slice(0, 7)} · ahorro ${netLabel}`,
      };
    });
  });

  constructor() {
    void this.finance.refresh();
    void this.tx.loadReferences().catch(() => undefined);
    void this.loadDashboard();
    void this.settings
      .preferences()
      .then((prefs) => this.layout.apply(prefs.home_section_order ?? [], prefs.home_hidden_sections ?? []))
      .catch(() => undefined);
    effect(() => {
      const range = this.range();
      untracked(() => void this.loadSeries(range));
    });
  }

  protected async saveLayout(result: ArrangeResult): Promise<void> {
    this.savingLayout.set(true);
    this.layoutError.set(null);
    try {
      const prefs = await this.settings.updatePreferences({ home_section_order: result.order, home_hidden_sections: result.hidden });
      this.layout.apply(prefs.home_section_order ?? result.order, prefs.home_hidden_sections ?? result.hidden);
      this.arranging.set(false);
    } catch (err) {
      this.layoutError.set(errorMessage(err));
    } finally {
      this.savingLayout.set(false);
    }
  }

  protected money(value: MoneyValue): string {
    return formatMoney(toCents(value.amount, minorUnits(value.currency)), value.currency);
  }

  protected amount(value: string | null | undefined, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency);
  }

  protected signedAmount(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency, { sign: true });
  }

  protected cents(value: number, currency: string): string {
    return formatMoney(value, currency);
  }

  protected abs(value: string): string {
    return String(Math.abs(Number(value)));
  }

  protected change(value: string | null): ReturnType<typeof percentChange> {
    return percentChange(value);
  }

  protected rate(value: string | null): string {
    if (value === null) return '—';
    return `${Number(value).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  }

  protected clamp(value: string | null): number {
    return Math.min(100, Math.max(0, Number(value ?? 0)));
  }

  protected totals(values: { amount: string; currency: string }[]): string {
    if (!values.length) return formatMoney(0, this.overview()?.currency ?? 'EUR');
    return values.map((value) => this.amount(value.amount, value.currency)).join(' + ');
  }

  protected label(date: string): string {
    return dayLabel(date);
  }

  protected relative(date: string): string {
    return dayLabel(date);
  }

  /** Avatar of an upcoming item, as transaction rows: transfer, merchant logo, then category. */
  protected upcomingLook(item: Upcoming): { logo: string | null; icon: string; color: string } {
    if (item.type === 'transfer') return { logo: null, icon: 'arrow-right-left', color: '#444CE7' };
    const merchant = item.merchantId ? this.tx.merchants().find((row) => row.id === item.merchantId) : undefined;
    if (merchant?.logo_url) return { logo: merchant.logo_url, icon: 'store', color: '#737373' };
    const category = item.categoryId ? this.tx.categories().find((row) => row.id === item.categoryId) : undefined;
    if (category) return { logo: null, icon: category.icon || 'shapes', color: category.color || '#737373' };
    if (merchant) return { logo: null, icon: 'store', color: '#737373' };
    return item.type === 'income'
      ? { logo: null, icon: 'arrow-down-left', color: 'var(--amount-in)' }
      : { logo: null, icon: 'receipt', color: 'var(--amount-out)' };
  }

  protected dayNumber(date: string): string {
    return String(Number(date.slice(8, 10)));
  }

  protected monthShort(date: string): string {
    const [year, month] = date.split('-').map(Number);
    return shortMonth.format(new Date(year, month - 1, 1)).replace('.', '');
  }

  protected signed(transaction: Transaction): string {
    return formatMoney(transaction.signed_amount_cents, transaction.currency, { sign: true });
  }

  protected onChanged(result: DrawerResult): void {
    if (result.kind === 'saved') {
      this.recent.update((items) => items.map((item) => (item.id === result.transaction.id ? result.transaction : item)));
    } else {
      void this.loadRecent();
    }
    void this.finance.refresh();
  }

  private async loadSeries(range: Range): Promise<void> {
    const end = new Date();
    const days = RANGES.find((item) => item.value === range)?.days;
    const start = days === null ? new Date(end.getFullYear(), 0, 1) : new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days ?? 30));
    try {
      let series = await this.planning.netWorthSeries(start, end);
      let points = this.toPoints(series);
      if (range === 'all') {
        // The long first request is coarse (monthly); ask again from the first record so
        // the series gets the granularity of its real span, then drop the empty lead-in.
        const first = trimLeadingFlat(points)[0]?.date;
        if (first && first > isoDate(start)) {
          const [year, month, day] = first.split('-').map(Number);
          series = await this.planning.netWorthSeries(new Date(year, month - 1, day), end);
          points = this.toPoints(series);
        }
        points = trimLeadingFlat(points);
      }
      if (range !== this.range()) return;
      this.series.set({ currency: series.currency, points });
    } catch {
      /* the chart keeps its skeleton; the overview error is shown above */
    }
  }

  private toPoints(series: NetWorthSeries): BalancePoint[] {
    const units = minorUnits(series.currency);
    return series.points.map((point) => ({ date: point.date, cents: toCents(point.value.amount, units) }));
  }

  private async loadRecent(): Promise<void> {
    try {
      // Only real income and expenses: no transfers, market valuations or posted loan interest.
      const page = await this.tx.list({ types: ['expense', 'income'] }, 1, 30);
      this.recent.set(page.items.filter((item) => isRealMovement(item)).slice(0, 8));
    } catch {
      /* optional widget */
    }
  }

  private async loadDashboard(): Promise<void> {
    const now = new Date();
    const start = monthStart(now);
    void this.loadRecent();
    void this.overviewApi
      .load(6)
      .then((data) => this.overview.set(data))
      .catch(() => undefined);
    void this.reports
      .spendingTrend({ type: 'monthly', start, end: now })
      .then((trend) => this.spending.set(trend))
      .catch(() => this.spendingError.set(true));
    try {
      const [current, next, payments] = await Promise.all([
        this.planning.agenda(start),
        this.planning.agenda(monthStart(now, 1)),
        this.planning.scheduledPayments(),
      ]);
      const map = new Map(payments.map((payment) => [payment.id, payment]));
      this.upcoming.set(upcomingItems([...current.data, ...next.data], map, isoDate(now)));
    } catch {
      this.upcoming.set([]);
    }
  }
}
