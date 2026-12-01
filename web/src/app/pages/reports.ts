import { Component, type WritableSignal, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { type Params, RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import { ACCOUNT_TYPE_LABELS, ACCOUNT_TYPE_STYLE, Finance } from '../core/finance';
import { formatMoney, isoDate, minorUnits, parseDate } from '../core/format';
import { type HouseholdReport, Phase3 } from '../core/phase3';
import type { ReportMonth } from '../core/planning';
import { Disclosures, storedSignal } from '../core/prefs';
import {
  type ActivityReport,
  type CashFlow,
  type CountBreakdown,
  type CountRow,
  type InvestmentSummary,
  type MonthlySummaryReport,
  type NetWorthGroup,
  type NetWorthSnapshot,
  PERIOD_TYPES,
  type ReportPeriod,
  type ReportPeriodType,
  Reports,
  type ReturnTrend,
  type SharedExpenses,
  type SpendingTrend,
  periodDays,
  periodFor,
  periodLabel,
  shiftPeriod,
} from '../core/reports';
import { Session } from '../core/session';
import { SettingsApi } from '../core/settings';
import { emptyFilters, filtersToParams } from '../core/transaction-filters';
import { Transactions } from '../core/transactions';
import { type BalancePoint, BalanceChart } from '../shared/balance-chart';
import { Icon } from '../shared/icon';
import { ReportSankey, ReportSpendingTrend } from '../shared/report-charts';
import { type ArrangeItem, SectionArranger } from '../shared/section-arranger';
import { SectionLayout, mergeOrder } from '../shared/section-order';
import { ReportBreakdown } from './reports/report-breakdown';
import { DEFAULT_REPORT_ORDER, REPORT_SECTIONS, type ReportSectionKey, reportOrderFromStored, reportOrderToStored } from './reports/reports-layout';

const shortMonth = new Intl.DateTimeFormat('es-ES', { month: 'short' });
const longMonth = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });

/** Bar heights (0–100) for income and expenses on a shared scale. */
export function monthBars(months: readonly Pick<ReportMonth, 'income' | 'expenses'>[]): { income: number; expenses: number }[] {
  const max = Math.max(1, ...months.flatMap((month) => [Number(month.income), Number(month.expenses)]));
  return months.map((month) => ({
    income: (Number(month.income) / max) * 100,
    expenses: (Number(month.expenses) / max) * 100,
  }));
}

/** Percentage change as "+12,3 %" (null when there is nothing to compare). */
export function changeLabel(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const text = Math.abs(number).toLocaleString('es-ES', { maximumFractionDigits: 1 });
  return `${number > 0 ? '+' : number < 0 ? '−' : ''}${text} %`;
}

type Flow = 'expenses' | 'income';

interface MyHousehold {
  report: HouseholdReport;
  share: number;
  /** Put into the common fund in the period. */
  common: number;
  /** Put towards specific expenses in the period. */
  specific: number;
  /** Still to put into the common fund for the period (agreed amount or what the others put in). */
  pending: number;
  ahead: number;
  categories: { name: string; mine: number; total: number }[];
}

@Component({
  selector: 'relay-reports',
  imports: [FormsModule, NgTemplateOutlet, RouterLink, Icon, BalanceChart, ReportSankey, ReportSpendingTrend, ReportBreakdown, SectionArranger],
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <header class="page-header">
      <div>
        <h1>Informes</h1>
        <p class="muted">Ingresos, gastos y evolución de tu patrimonio</p>
      </div>
      <div class="header-actions">
        <button type="button" class="button button--outline" [class.active]="arranging()" [attr.aria-pressed]="arranging()" aria-label="Organizar secciones"
          title="Cambiar el orden de las secciones" (click)="arranging.set(!arranging())">
          <relay-icon name="layout-grid" /><span class="hide-sm">Organizar</span>
        </button>
        <a class="button button--outline" routerLink="/reports/print" [queryParams]="printQuery()" target="_blank" rel="noopener" aria-label="Imprimir informe">
          <relay-icon name="printer" /><span class="hide-sm">Imprimir</span>
        </a>
      </div>
    </header>

    @if (householdAccounts().length) {
      <label class="household-toggle" title="Suma a tus gastos tu parte de los gastos de las cuentas del hogar; los ingresos de los demás miembros nunca cuentan como tuyos">
        <input type="checkbox" class="txd-switch" [checked]="includeHousehold()" (change)="includeHousehold.set($any($event.target).checked)" />
        <span><strong>Incluir mi parte del hogar</strong>
          <small>{{ includeHousehold() ? 'Tus gastos suman tu parte de los gastos comunes' : 'Solo tus gastos personales; el hogar se ve en su sección' }}</small></span>
      </label>
    }

    <div class="period-bar">
      <div class="segmented segmented--scroll" role="radiogroup" aria-label="Periodo del informe">
        @for (option of periodTypes; track option.value) {
          <button type="button" role="radio" [class.active]="period().type === option.value"
            [attr.aria-checked]="period().type === option.value" (click)="choose(option.value)">{{ option.label }}</button>
        }
      </div>
      @if (period().type === 'custom') {
        <div class="custom-range">
          <label>Desde <input type="date" class="select" [ngModel]="startInput()" (ngModelChange)="setCustom($event, null)" [max]="endInput()" /></label>
          <span class="muted">—</span>
          <label>Hasta <input type="date" class="select" [ngModel]="endInput()" (ngModelChange)="setCustom(null, $event)" [min]="startInput()" /></label>
        </div>
      }
      <div class="period-nav">
        <button type="button" class="icon-button" aria-label="Periodo anterior" title="Periodo anterior (←)" aria-keyshortcuts="ArrowLeft"
          (click)="step(-1)"><relay-icon name="chevron-left" /></button>
        <span class="period-label">{{ label() }}</span>
        <button type="button" class="icon-button" aria-label="Periodo siguiente" title="Periodo siguiente (→)" aria-keyshortcuts="ArrowRight"
          [disabled]="!canGoForward()" (click)="step(1)"><relay-icon name="chevron-right" /></button>
      </div>
    </div>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    <!-- ── Resumen ─────────────────────────────────────────── -->
    <div class="report-kpis">
      @if (activity(); as data) {
        <section class="report-kpi" style="--tone: var(--amount-in)">
          <p class="report-kpi-label"><span class="report-kpi-icon"><relay-icon name="trending-up" /></span>Ingresos</p>
          <p class="report-kpi-value privacy-sensitive">{{ amount(data.current.income.amount, data.currency) }}</p>
          <p class="report-kpi-foot">
            @if (Number(data.previous.income.amount) !== 0 && change(data.income_change_percent); as text) {
              <span class="delta-chip" [attr.data-tone]="tone(data.income_change_percent, true)">{{ text }}</span>
            }
            <span class="muted privacy-sensitive">Anterior {{ amount(data.previous.income.amount, data.currency) }}</span>
          </p>
        </section>
        <section class="report-kpi" style="--tone: var(--amount-out)">
          <p class="report-kpi-label"><span class="report-kpi-icon"><relay-icon name="trending-down" /></span>Gastos</p>
          <p class="report-kpi-value privacy-sensitive">{{ amount(data.current.expenses.amount, data.currency) }}</p>
          <p class="report-kpi-foot">
            @if (Number(data.previous.expenses.amount) !== 0 && change(data.expense_change_percent); as text) {
              <span class="delta-chip" [attr.data-tone]="tone(data.expense_change_percent, false)">{{ text }}</span>
            }
            <span class="muted privacy-sensitive">Anterior {{ amount(data.previous.expenses.amount, data.currency) }}</span>
          </p>
          @if (data.includes_household_share && data.household_share && Number(data.household_share.amount) !== 0) {
            <p class="report-kpi-foot"><span class="muted privacy-sensitive">Incluye {{ money(data.household_share) }} de tu parte del hogar</span></p>
          }
        </section>
        <section class="report-kpi" style="--tone: var(--color-indigo-500)">
          <p class="report-kpi-label"><span class="report-kpi-icon"><relay-icon name="piggy-bank" /></span>Ahorro neto</p>
          <p class="report-kpi-value privacy-sensitive" [class.amount--income]="Number(data.net_savings.amount) > 0"
            [class.amount--debt]="Number(data.net_savings.amount) < 0">{{ amount(data.net_savings.amount, data.currency) }}</p>
          <p class="report-kpi-foot">
            <span class="delta-chip" title="Tasa de ahorro sobre los ingresos">{{ savingsRate(data) }}</span>
            <span class="muted privacy-sensitive">{{ adjusted(data) ? 'Ajustado ' + amount(data.adjusted_savings.amount, data.currency) : 'Anterior ' + previousSavings(data) }}</span>
          </p>
        </section>
        <section class="report-kpi" style="--tone: var(--color-blue-500)">
          <p class="report-kpi-label"><span class="report-kpi-icon"><relay-icon [name]="Number(data.current.investment_return.amount) < 0 ? 'trending-down' : 'chart-line'" /></span>Rendimiento de inversiones</p>
          <p class="report-kpi-value privacy-sensitive" [class.amount--income]="Number(data.current.investment_return.amount) > 0"
            [class.amount--debt]="Number(data.current.investment_return.amount) < 0">{{ signedAmount(data.current.investment_return.amount, data.currency) }}</p>
          <p class="report-kpi-foot"><span class="muted privacy-sensitive">Anterior {{ signedAmount(data.previous.investment_return.amount, data.currency) }}</span></p>
        </section>
        <section class="report-kpi" style="--tone: var(--color-orange-500)">
          <p class="report-kpi-label"><span class="report-kpi-icon"><relay-icon name="calculator" /></span>Gastos ajustados</p>
          <p class="report-kpi-value privacy-sensitive">{{ amount(data.adjusted_expenses.amount, data.currency) }}</p>
          <p class="report-kpi-foot"><span class="muted">Tu parte: los gastos compartidos cuentan a mitad</span></p>
        </section>
        <section class="report-kpi" style="--tone: var(--color-violet-500)">
          <p class="report-kpi-label"><span class="report-kpi-icon"><relay-icon name="users" /></span>Gastos compartidos</p>
          @if (shared(); as extra) {
            @if (extra.debt.has_data) {
              @let pending = Number(extra.debt.pending_debt.amount) > 0;
              <p class="report-kpi-value privacy-sensitive" [style.color]="pending ? 'var(--color-warning)' : 'var(--amount-in)'">{{ money(extra.debt.pending_debt) }}</p>
              <p class="report-kpi-foot"><span class="muted">{{ pending ? 'Pendiente de cobrar' : 'Sin deuda pendiente' }}</span></p>
            } @else {
              <p class="report-kpi-value muted">—</p>
              <p class="report-kpi-foot"><span class="muted">Sin datos de gastos compartidos</span></p>
            }
          } @else {
            <p class="skeleton report-kpi-skeleton"></p><p class="skeleton skeleton-line short"></p>
          }
        </section>
      } @else {
        @for (item of [1, 2, 3, 4, 5, 6]; track item) {
          <section class="report-kpi"><p class="skeleton skeleton-line"></p><p class="skeleton report-kpi-skeleton"></p><p class="skeleton skeleton-line short"></p></section>
        }
      }
    </div>

    <!-- ── Secciones, en el orden del usuario ──────────────── -->
    @if (arranging()) {
      <relay-section-arranger heading="Organizar informes" [items]="arrangeItems()" [defaults]="defaultOrder" [saving]="savingLayout()"
        (saved)="saveLayout($event.order)" (cancelled)="arranging.set(false)" />
    } @else {
      @for (key of visibleSections(); track key) {
        @switch (key) {
          @case ('flow') { <ng-container [ngTemplateOutlet]="flowSection" /> }
          @case ('trend') { <ng-container [ngTemplateOutlet]="trendSection" /> }
          @case ('months') { <ng-container [ngTemplateOutlet]="monthsSection" /> }
          @case ('breakdown') { <ng-container [ngTemplateOutlet]="breakdownSection" /> }
          @case ('merchants') { <ng-container [ngTemplateOutlet]="merchantsSection" /> }
          @case ('tags') { <ng-container [ngTemplateOutlet]="tagsSection" /> }
          @case ('networth') { <ng-container [ngTemplateOutlet]="networthSection" /> }
          @case ('investments') { <ng-container [ngTemplateOutlet]="investmentsSection" /> }
          @case ('household') { <ng-container [ngTemplateOutlet]="householdSection" /> }
        }
      }
    }

    <!-- ── Flujo de caja ───────────────────────────────────── -->
    <ng-template #flowSection>
    <section class="card report">
      <ng-container *ngTemplateOutlet="head; context: { key: 'flow', icon: 'waves', tone: 'var(--color-blue-500)', title: 'Flujo de caja', subtitle: 'De dónde viene el dinero y a dónde va · ' + cashFlowMonth() }" />
      @if (sections.isOpen('flow')) {
        @if (period().type !== 'monthly') {
          <p class="hint"><relay-icon name="info" />El diagrama muestra el último mes del periodo.</p>
        }
        @if (cashFlow(); as flow) {
          <div class="mini-totals">
            <div><span>Entradas</span><strong class="amount--income privacy-sensitive">{{ amount(flow.income, flow.currency) }}</strong></div>
            <div><span>Salidas</span><strong class="amount--debt privacy-sensitive">{{ amount(flow.spending, flow.currency) }}</strong></div>
            <div><span>Neto</span><strong class="privacy-sensitive" [class.amount--income]="Number(flow.net_savings) > 0"
              [class.amount--debt]="Number(flow.net_savings) < 0">{{ signedAmount(flow.net_savings, flow.currency) }}</strong></div>
            <div><span>Tasa de ahorro</span><strong>{{ rate(flow.savings_rate) }}</strong></div>
          </div>
          @if (flow.sankey?.nodes?.length) {
            <relay-report-sankey [nodes]="flow.sankey!.nodes" [links]="flow.sankey!.links" [currency]="flow.currency" />
          } @else {
            <p class="chart-empty muted">Sin movimientos en este mes.</p>
          }
        } @else {
          <div class="mini-totals">@for (i of [1, 2, 3, 4]; track i) {<div><p class="skeleton skeleton-line"></p></div>}</div>
          <p class="skeleton sankey-skeleton"></p>
        }
      }
    </section>
    </ng-template>

    <!-- ── Gasto acumulado ─────────────────────────────────── -->
    <ng-template #trendSection>
    <section class="card report">
      <ng-container *ngTemplateOutlet="head; context: { key: 'trend', icon: 'chart-area', tone: 'var(--amount-out)', title: 'Gasto acumulado', subtitle: 'Día a día frente al periodo anterior' }" />
      @if (sections.isOpen('trend')) {
        @if (!trendAvailable()) {
          <p class="chart-empty muted">La comparación diaria está disponible para periodos de hasta 92 días.</p>
        } @else if (trend(); as data) {
          <div class="mini-totals">
            <div><span>Este periodo</span><strong class="privacy-sensitive">{{ amount(data.current_total, data.currency) }}</strong></div>
            <div><span>Mismo punto del anterior</span><strong class="privacy-sensitive">{{ amount(data.comparison_total, data.currency) }}</strong></div>
            <div><span>Diferencia</span>
              <strong class="privacy-sensitive" [class.amount--debt]="Number(data.delta) > 0" [class.amount--income]="Number(data.delta) < 0">{{ signedAmount(data.delta, data.currency) }}</strong></div>
            <div class="legend-cell">
              <span class="legend-line legend-line--current">Este periodo</span>
              <span class="legend-line legend-line--previous">Anterior</span>
            </div>
          </div>
          <relay-report-spending-trend [current]="data.current" [previous]="data.previous" [currency]="data.currency" />
        } @else {
          <div class="mini-totals">@for (i of [1, 2, 3, 4]; track i) {<div><p class="skeleton skeleton-line"></p></div>}</div>
          <p class="skeleton chart-skeleton"></p>
        }
      }
    </section>
    </ng-template>

    <!-- ── Tendencias ──────────────────────────────────────── -->
    <ng-template #monthsSection>
    <section class="card report">
      <ng-container *ngTemplateOutlet="head; context: { key: 'months', icon: 'chart-column', tone: 'var(--color-violet-500)', title: 'Tendencias', subtitle: 'Últimos 12 meses hasta ' + cashFlowMonth() }" />
      @if (sections.isOpen('months')) {
        @if (summary(); as data) {
          <div class="mini-totals">
            <div><span>Ingreso medio</span><strong class="amount--income privacy-sensitive">{{ amount(data.averages.income, data.currency) }}</strong></div>
            <div><span>Gasto medio</span><strong class="amount--debt privacy-sensitive">{{ amount(data.averages.expenses, data.currency) }}</strong></div>
            <div><span>Ahorro medio</span><strong class="privacy-sensitive" [class.amount--debt]="Number(data.averages.net_savings) < 0">{{ amount(data.averages.net_savings, data.currency) }}</strong></div>
            <div><span>Tasa media</span><strong>{{ rate(data.averages.savings_rate) }}</strong></div>
          </div>
          <div class="bars-legend">
            <span class="legend-item legend-item--income">Ingresos</span>
            <span class="legend-item legend-item--expense">Gastos</span>
            <span class="muted small">Pulsa un mes para resaltarlo en la tabla</span>
          </div>
          <div class="bars" role="list">
            @for (month of data.months; track month.month; let i = $index) {
              <button type="button" class="bar-group" role="listitem" [class.active]="month.month === selectedMonth()" [class.partial]="month.partial"
                [attr.aria-label]="monthName(month.month) + ': ingresos ' + amount(month.income, data.currency) + ', gastos ' + amount(month.expenses, data.currency)"
                [title]="monthName(month.month) + ' · neto ' + amount(month.net_savings, data.currency)"
                (click)="selectedMonth.set(selectedMonth() === month.month ? null : month.month)">
                <span class="bar-pair">
                  <span class="bar bar--income" [style.height.%]="bars()[i].income"></span>
                  <span class="bar bar--expense" [style.height.%]="bars()[i].expenses"></span>
                </span>
                <span class="bar-label">{{ short(month.month) }}</span>
              </button>
            }
          </div>
          <div class="table-wrap">
            <table class="table report-table">
              <thead>
                <tr><th>Mes</th><th class="num">Ingresos</th><th class="num">Gastos</th><th class="num">Neto</th><th class="num">Tasa de ahorro</th></tr>
              </thead>
              <tbody>
                @for (month of reversedMonths(); track month.month) {
                  <tr [class.highlight]="month.month === selectedMonth()">
                    <td class="month-cell">{{ monthName(month.month) }}@if (month.partial) {<span class="pill">en curso</span>}</td>
                    <td class="num amount--income privacy-sensitive">{{ amount(month.income, data.currency) }}</td>
                    <td class="num privacy-sensitive">{{ amount(month.expenses, data.currency) }}</td>
                    <td class="num privacy-sensitive strong" [class.amount--debt]="Number(month.net_savings) < 0">{{ signedAmount(month.net_savings, data.currency) }}</td>
                    <td class="num">
                      <span class="rate-cell"><span class="rate-bar"><span [style.width.%]="clamp(month.savings_rate)"></span></span>{{ rate(month.savings_rate) }}</span>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <div class="mini-totals">@for (i of [1, 2, 3, 4]; track i) {<div><p class="skeleton skeleton-line"></p></div>}</div>
          <p class="skeleton chart-skeleton"></p>
        }
      }
    </section>
    </ng-template>

    <!-- ── Desglose de movimientos ─────────────────────────── -->
    <ng-template #breakdownSection>
    <section class="card report">
      <ng-container *ngTemplateOutlet="head; context: { key: 'breakdown', icon: 'shapes', tone: 'var(--color-orange-500)', title: 'Desglose de movimientos', subtitle: 'Ingresos, gastos y transferencias por categoría, con sus movimientos' }" />
      @if (sections.isOpen('breakdown')) {
        @if (startDay() !== null) {
          <relay-report-breakdown [period]="period()" />
        }
      }
    </section>
    </ng-template>

    <!-- ── Comercios ───────────────────────────────────────── -->
    <ng-template #merchantsSection>
    <section class="card report">
      <ng-container *ngTemplateOutlet="head; context: { key: 'merchants', icon: 'store', tone: 'var(--color-green-500)', title: 'Comercios', subtitle: 'Dónde se concentran tus ' + flowLabel().toLowerCase(), flowToggle: true }" />
      @if (sections.isOpen('merchants')) {
        @if (merchants(); as report) {
          <ng-container *ngTemplateOutlet="countTable; context: { rows: report[flow()], currency: report.currency, kind: 'merchant' }" />
        } @else {
          @for (row of [1, 2, 3, 4]; track row) {<p class="skeleton skeleton-row"></p>}
        }
      }
    </section>
    </ng-template>

    <!-- ── Etiquetas ───────────────────────────────────────── -->
    <ng-template #tagsSection>
    <section class="card report">
      <ng-container *ngTemplateOutlet="head; context: { key: 'tags', icon: 'tags', tone: 'var(--color-yellow-500)', title: 'Etiquetas', subtitle: 'Las transacciones con varias etiquetas cuentan en cada una', flowToggle: true }" />
      @if (sections.isOpen('tags')) {
        @if (tags(); as report) {
          <ng-container *ngTemplateOutlet="countTable; context: { rows: report[flow()], currency: report.currency, kind: 'tag' }" />
        } @else {
          @for (row of [1, 2, 3]; track row) {<p class="skeleton skeleton-row"></p>}
        }
      }
    </section>
    </ng-template>

    <!-- ── Patrimonio neto ─────────────────────────────────── -->
    <ng-template #networthSection>
    <section class="card report">
      <ng-container *ngTemplateOutlet="head; context: { key: 'networth', icon: 'scale', tone: 'var(--color-indigo-500)', title: 'Patrimonio neto', subtitle: 'Activos menos deudas, hoy y en el periodo' }" />
      @if (sections.isOpen('networth')) {
        <div class="mini-totals mini-totals--big">
          @if (snapshot(); as now) {
            <div><span>Patrimonio actual</span><strong class="privacy-sensitive" [class.amount--debt]="Number(now.net_worth.amount) < 0">{{ money(now.net_worth) }}</strong></div>
            <div><span>Activos</span><strong class="amount--income privacy-sensitive">{{ money(now.assets) }}</strong></div>
            <div><span>Deudas</span><strong class="amount--debt privacy-sensitive">{{ money(now.liabilities) }}</strong></div>
          } @else {
            @for (i of [1, 2, 3]; track i) {<div><p class="skeleton skeleton-line"></p><p class="skeleton skeleton-line short"></p></div>}
          }
          <div><span>Cambio en el gráfico</span>
            @if (netWorthChange(); as change) {
              <strong class="privacy-sensitive" [class.amount--income]="change.cents > 0" [class.amount--debt]="change.cents < 0">{{ change.text }}</strong>
            } @else {
              <p class="skeleton skeleton-line short"></p>
            }
          </div>
        </div>
        @if (netWorth(); as series) {
          <relay-balance-chart [points]="series.points" [currency]="series.currency" [tone]="netWorthTone()" />
        } @else {
          <p class="skeleton chart-skeleton"></p>
        }
        @if (snapshot(); as now) {
          @if (Number(now.assets.amount) + Number(now.liabilities.amount) > 0) {
            <div class="balance-split" aria-hidden="true">
              <span class="balance-split-assets" [style.flex-grow]="Number(now.assets.amount)"></span>
              <span class="balance-split-debts" [style.flex-grow]="Number(now.liabilities.amount)"></span>
            </div>
          }
          <div class="nw-groups">
            <div>
              <h3 class="group-title"><span class="dot dot--in"></span>Activos</h3>
              @for (group of now.asset_groups ?? []; track group.key) {
                <ng-container *ngTemplateOutlet="nwGroup; context: { group: group, total: now.assets.amount, currency: now.currency }" />
              } @empty {
                <p class="muted small">Sin activos.</p>
              }
            </div>
            <div>
              <h3 class="group-title"><span class="dot dot--out"></span>Deudas</h3>
              @for (group of now.liability_groups ?? []; track group.key) {
                <ng-container *ngTemplateOutlet="nwGroup; context: { group: group, total: now.liabilities.amount, currency: now.currency }" />
              } @empty {
                <p class="muted small">Sin deudas.</p>
              }
            </div>
          </div>
        }
      }
    </section>
    </ng-template>

    <!-- ── Inversiones ─────────────────────────────────────── -->
    <ng-template #investmentsSection>
    @if (showInvestments()) {
      <section class="card report">
        <ng-container *ngTemplateOutlet="head; context: { key: 'investments', icon: 'chart-line', tone: 'var(--color-blue-500)', title: 'Inversiones', subtitle: 'Cartera, aportaciones y rentabilidad del periodo' }" />
        @if (sections.isOpen('investments')) {
          @if (investments(); as data) {
            <div class="mini-totals mini-totals--big">
              <div><span>Valor de la cartera</span><strong class="privacy-sensitive">{{ money(data.portfolio_value) }}</strong></div>
              <div><span>Posiciones</span><strong class="privacy-sensitive">{{ money(data.holdings) }}</strong></div>
              <div><span>Efectivo</span><strong class="privacy-sensitive">{{ money(data.cash) }}</strong></div>
              <div><span>Plusvalías latentes</span><strong class="privacy-sensitive" [class.amount--income]="Number(data.unrealized_gains.amount) > 0"
                [class.amount--debt]="Number(data.unrealized_gains.amount) < 0">{{ signedMoney(data.unrealized_gains) }}</strong></div>
              @if (data.return_trend; as ret) {
                <div><span>Rentabilidad del periodo</span><strong class="privacy-sensitive" [class.amount--income]="Number(ret.value.amount) > 0"
                  [class.amount--debt]="Number(ret.value.amount) < 0">{{ signedMoney(ret.value) }}
                  <small>{{ ret.percent_formatted }}</small></strong></div>
              }
            </div>

            <h3 class="group-title">Movimientos del periodo</h3>
            <div class="flow-tiles">
              <div class="flow-tile" style="--tone: var(--color-green-500)">
                <span class="flow-icon"><relay-icon name="trending-up" /></span>
                <div><span>Aportaciones</span><strong class="privacy-sensitive">{{ money(data.totals.contributions) }}</strong><small>Dinero que entra en tus inversiones</small></div>
              </div>
              <div class="flow-tile" style="--tone: var(--color-orange-500)">
                <span class="flow-icon"><relay-icon name="trending-down" /></span>
                <div><span>Retiradas</span><strong class="privacy-sensitive">{{ money(data.totals.withdrawals) }}</strong><small>Dinero que sale de tus inversiones</small></div>
              </div>
              <div class="flow-tile" style="--tone: var(--color-indigo-500)">
                <span class="flow-icon"><relay-icon name="arrow-right-left" /></span>
                <div><span>Flujo neto</span><strong class="privacy-sensitive">{{ netFlow(data) }}</strong><small>Aportaciones menos retiradas</small></div>
              </div>
              <div class="flow-tile" style="--tone: var(--color-violet-500)">
                <span class="flow-icon"><relay-icon name="coins" /></span>
                <div><span>Dividendos e intereses</span><strong class="privacy-sensitive">{{ dividendsAndInterest(data) }}</strong>
                  <small>{{ data.totals.trades_count }} {{ data.totals.trades_count === 1 ? 'operación' : 'operaciones' }}</small></div>
              </div>
            </div>

            @if (data.managed_accounts?.length) {
              <h3 class="group-title">Carteras gestionadas</h3>
              @if (data.managed_totals; as managed) {
                <div class="mini-totals">
                  <div><span>Valor</span><strong class="privacy-sensitive">{{ money(managed.portfolio_value) }}</strong></div>
                  <div><span>Rentabilidad del periodo</span><strong class="privacy-sensitive" [class.amount--income]="Number(managed.period_return.amount) > 0"
                    [class.amount--debt]="Number(managed.period_return.amount) < 0">{{ signedMoney(managed.period_return) }}</strong></div>
                  <div><span>Rentabilidad total</span>
                    @if (managed.total_return_trend; as total) {
                      <strong class="privacy-sensitive" [class.amount--income]="Number(total.value.amount) > 0" [class.amount--debt]="Number(total.value.amount) < 0">
                        {{ signedMoney(total.value) }} <small>{{ trendPercent(total) }}</small></strong>
                    } @else {
                      <strong class="muted">—</strong>
                    }
                  </div>
                  <div><span>Aportado / retirado</span><strong class="privacy-sensitive">{{ money(managed.period_contributions) }} / {{ money(managed.period_withdrawals) }}</strong></div>
                </div>
              }
              <div class="table-wrap">
                <table class="table report-table">
                  <thead><tr><th>Cuenta</th><th class="num">Rentabilidad del periodo</th><th class="num">Rentabilidad total</th><th class="num">%</th></tr></thead>
                  <tbody>
                    @for (row of data.managed_accounts; track row.account_id) {
                      <tr>
                        <td><a class="row-link" [routerLink]="['/accounts', row.account_id]">{{ row.name || accountName(row.account_id) }}</a>
                          @if (row.tax_treatment && row.tax_treatment !== 'taxable') {<span class="pill">{{ taxLabel(row.tax_treatment) }}</span>}</td>
                        <td class="num privacy-sensitive strong" [class.amount--income]="Number(row.period_return.amount) > 0"
                          [class.amount--debt]="Number(row.period_return.amount) < 0">{{ signedMoney(row.period_return) }}</td>
                        <td class="num privacy-sensitive" [class.amount--income]="Number(row.total_return_trend?.value?.amount ?? 0) > 0"
                          [class.amount--debt]="Number(row.total_return_trend?.value?.amount ?? 0) < 0">{{ row.total_return_trend ? signedMoney(row.total_return_trend.value) : '—' }}</td>
                        <td class="num muted">{{ row.total_return_trend ? trendPercent(row.total_return_trend) : '—' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          } @else {
            <div class="mini-totals">@for (i of [1, 2, 3, 4]; track i) {<div><p class="skeleton skeleton-line"></p></div>}</div>
            @for (row of [1, 2]; track row) {<p class="skeleton skeleton-row"></p>}
          }
        }
      </section>
    }
    </ng-template>

    <!-- ── Hogar y gastos compartidos ──────────────────────── -->
    <ng-template #householdSection>
    @if (showHousehold()) {
      <section class="card report">
        <ng-container *ngTemplateOutlet="head; context: { key: 'household', icon: 'users', tone: 'var(--color-orange-500)', title: 'Hogar y gastos compartidos', subtitle: 'Tus aportaciones al fondo común, tu parte de los gastos comunes y lo que te deben' }" />
        @if (sections.isOpen('household')) {
          @if (shared(); as data) {
            @if (data.debt.has_data || Number(data.adjusted_expenses.amount) !== 0) {
              <div class="mini-totals">
                <div><span>{{ Number(data.debt.pending_debt.amount) > 0 ? 'Pendiente de cobrar' : 'Gastos compartidos saldados' }}</span>
                  <strong class="privacy-sensitive" [class.amount--income]="Number(data.debt.pending_debt.amount) > 0">{{ money(data.debt.pending_debt) }}</strong></div>
                <div><span>Tus gastos ajustados</span><strong class="privacy-sensitive">{{ money(data.adjusted_expenses) }}</strong></div>
              </div>
            }
          }
          @for (home of households(); track home.report.account_id) {
            <div class="home-card">
              <div class="home-head">
                <a class="row-link home-name" routerLink="/household"><relay-icon name="house" />{{ home.report.account_name }}</a>
                <span class="muted small privacy-sensitive">Gasto total del hogar {{ amount(home.report.totals.expenses, home.report.currency) }}</span>
              </div>
              <div class="mini-totals">
                <div><span>Aportado al fondo común</span><strong class="privacy-sensitive amount--income">{{ amount(String(home.common), home.report.currency) }}</strong></div>
                @if (home.specific > 0) {
                  <div><span>Para gastos concretos</span><strong class="privacy-sensitive">{{ amount(String(home.specific), home.report.currency) }}</strong></div>
                }
                <div><span>{{ home.pending > 0.005 ? 'Pendiente de aportar' : home.ahead > 0.005 ? 'Adelantado' : 'Aportación' }}</span>
                  <strong class="privacy-sensitive" [style.color]="home.pending > 0.005 ? 'var(--color-warning)' : 'var(--amount-in)'">{{
                    home.pending > 0.005 ? amount(String(home.pending), home.report.currency) : home.ahead > 0.005 ? '+' + amount(String(home.ahead), home.report.currency) : 'Al día' }}</strong></div>
                <div><span>Tu parte del gasto común</span><strong class="privacy-sensitive">{{ amount(String(home.share), home.report.currency) }}</strong></div>
              </div>
              <p class="muted small">Las aportaciones son transferencias a una cuenta de la que eres parte: {{ includeHousehold()
                ? 'en Gastos cuenta tu parte del gasto común, no lo que aportas.' : 'no cuentan como gasto; activa «Incluir mi parte del hogar» para sumar tu parte del gasto común.' }}</p>
              @if (home.categories.length) {
                <div class="table-wrap">
                  <table class="table report-table">
                    <thead><tr><th>Categoría</th><th class="num">Tu parte</th><th class="num">Total del hogar</th></tr></thead>
                    <tbody>
                      @for (row of home.categories; track row.name) {
                        <tr>
                          <td>{{ row.name }}</td>
                          <td class="num privacy-sensitive strong">{{ amount(String(row.mine), home.report.currency) }}</td>
                          <td class="num muted privacy-sensitive">{{ amount(String(row.total), home.report.currency) }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }
            </div>
          }
          @if (!households().length && shared() && !shared()!.debt.has_data && Number(shared()!.adjusted_expenses.amount) === 0) {
            <p class="muted small">No hay gastos compartidos en este periodo. Marca una transacción como gasto compartido para verla aquí.</p>
          }
        }
      </section>
    }
    </ng-template>

    <!-- ── Plantillas ──────────────────────────────────────── -->
    <ng-template #head let-key="key" let-icon="icon" let-tone="tone" let-title="title" let-subtitle="subtitle" let-flowToggle="flowToggle">
      <header class="report-head" [class.report-head--closed]="!sections.isOpen(key)" [style.--tone]="tone">
        <button type="button" class="report-toggle" [attr.aria-expanded]="sections.isOpen(key)" (click)="sections.toggle(key)"
          [title]="sections.isOpen(key) ? 'Plegar sección' : 'Desplegar sección'">
          <span class="report-icon" aria-hidden="true"><relay-icon [name]="icon" /></span>
          <span class="report-title"><h2>{{ title }}</h2><small>{{ subtitle }}</small></span>
          <relay-icon name="chevron-down" class="report-caret" />
        </button>
        @if (flowToggle && sections.isOpen(key)) {
          <div class="segmented segmented--small" role="radiogroup" [attr.aria-label]="'Tipo en ' + title">
            <button type="button" role="radio" [class.active]="flow() === 'expenses'" [attr.aria-checked]="flow() === 'expenses'" (click)="flow.set('expenses')">Gastos</button>
            <button type="button" role="radio" [class.active]="flow() === 'income'" [attr.aria-checked]="flow() === 'income'" (click)="flow.set('income')">Ingresos</button>
          </div>
        }
      </header>
    </ng-template>

    <ng-template #countTable let-rows="rows" let-currency="currency" let-kind="kind">
      @if (rows.length) {
        <div class="count-list">
          <div class="count-row count-row--head">
            <span></span><span>Nombre</span><span class="num">Peso</span><span class="num">Movs.</span><span class="num">Media</span><span class="num">Total</span>
          </div>
          @for (row of rows; track (row.merchant_id ?? row.tag_id ?? '') + ':' + row.name; let i = $index) {
            @if (movementsLink(kind, row); as params) {
              <a class="count-row count-row--link" routerLink="/transactions" [queryParams]="params"
                [title]="'Ver los movimientos de ' + countName(row, kind) + ' en este periodo'">
                <ng-container *ngTemplateOutlet="countCells; context: { row: row, i: i, rows: rows, currency: currency, kind: kind }" />
              </a>
            } @else {
              <div class="count-row">
                <ng-container *ngTemplateOutlet="countCells; context: { row: row, i: i, rows: rows, currency: currency, kind: kind }" />
              </div>
            }
          }
        </div>
      } @else {
        <p class="empty-list muted">Sin datos en este periodo.</p>
      }
    </ng-template>

    <ng-template #countCells let-row="row" let-i="i" let-rows="rows" let-currency="currency" let-kind="kind">
      @if (kind === 'merchant') {
        @if (!row.merchant_id) {
          <span class="count-avatar count-avatar--none" title="Movimientos sin comercio asignado"><relay-icon name="store" /></span>
        } @else if (merchantLogo(row); as logo) {
          <img class="count-logo" [src]="logo" alt="" width="28" height="28" loading="lazy" />
        } @else {
          <span class="count-avatar" [style.--tone]="rankTone(i)">{{ initial(row.name) }}</span>
        }
      } @else {
        <span class="count-avatar count-avatar--tag" [style.--tone]="tagColor(row)"><relay-icon name="tag" /></span>
      }
      <span class="count-name">
        <strong class="truncate" [class.muted]="!row.name">{{ countName(row, kind) }}</strong>
        <span class="breakdown-bar"><span [style.width.%]="relativeTo(rows, row)" [style.background-color]="kind === 'tag' ? tagColor(row) : rankTone(i)"></span></span>
      </span>
      <span class="num muted">{{ weightOf(rows, row) }}</span>
      <span class="num muted">{{ row.transactions_count }}</span>
      <span class="num muted privacy-sensitive">{{ amount(row.average, currency) }}</span>
      <span class="num strong privacy-sensitive">{{ amount(row.amount, currency) }}</span>
    </ng-template>

    <ng-template #nwGroup let-group="group" let-total="total" let-currency="currency">
      <div class="nw-row" [style.--tone]="groupColor(group)">
        <span class="cat-icon"><relay-icon [name]="groupIcon(group)" /></span>
        <span class="count-name">
          <strong class="truncate">{{ groupName(group) }}</strong>
          <small class="muted">{{ group.accounts_count }} {{ group.accounts_count === 1 ? 'cuenta' : 'cuentas' }} · {{ share(group.total, total) }}</small>
        </span>
        <span class="breakdown-bar"><span [style.width.%]="shareValue(group.total, total)" [style.background-color]="groupColor(group)"></span></span>
        <span class="breakdown-amount privacy-sensitive">{{ amount(group.total, currency) }}</span>
      </div>
    </ng-template>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; container-type: inline-size; }
    .header-actions { display: flex; gap: 8px; }
    .header-actions .button.active { border-color: var(--color-indigo-500); color: var(--color-indigo-500); }
    /* Summary: two rows of three, fewer columns when narrow. */
    .report-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    @container (max-width: 680px) { .report-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @container (max-width: 400px) { .report-kpis { grid-template-columns: minmax(0, 1fr); } }
    .period-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
    .segmented--scroll { max-width: 100%; overflow-x: auto; scrollbar-width: none; }
    .segmented--scroll button { white-space: nowrap; }
    .custom-range { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 8px;
      background-color: var(--color-surface-inset); font-size: 13px; color: var(--text-secondary); }
    .custom-range label { display: inline-flex; align-items: center; gap: 6px; }
    .custom-range input { width: auto; }
    .period-nav { display: flex; align-items: center; gap: 4px; margin-left: auto; }
    .period-label { min-width: 11rem; text-align: center; font-weight: var(--font-weight-semibold); font-size: 15px; }
    .period-label::first-letter { text-transform: uppercase; }
    .icon-button:disabled { opacity: 0.4; cursor: not-allowed; }

    /* Section header */
    .report { gap: 18px; }
    .report-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: -16px -16px 0; padding: 14px 16px;
      border-bottom: 1px solid var(--border-secondary); }
    .report-head--closed { border-bottom: 0; margin-bottom: -18px; }
    .report-toggle { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 14rem; padding: 0; border: 0; background: none;
      color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .report-icon { display: grid; place-items: center; flex-shrink: 0; width: 36px; height: 36px; border-radius: 10px; font-size: 18px;
      color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent); }
    .report-title { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1; }
    .report-title h2 { font-size: 17px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; }
    .report-title small { font-size: 12.5px; color: var(--text-secondary); }
    .report-title small::first-letter { text-transform: uppercase; }
    .report-caret { flex-shrink: 0; color: var(--text-subdued); transition: transform 150ms; }
    .report-toggle[aria-expanded='false'] .report-caret { transform: rotate(-90deg); }
    .report-toggle:hover .report-caret { color: var(--text-primary); }

    .hint { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-secondary); }

    .legend-cell { justify-content: center; gap: 6px !important; }
    .legend-line { font-size: 12px; color: var(--text-secondary); }
    .legend-line::before { content: ''; display: inline-block; width: 16px; height: 0; margin-right: 6px; vertical-align: middle; border-top: 2px solid; }
    .legend-line--current::before { border-color: var(--amount-out); }
    .legend-line--previous::before { border-top-style: dashed; border-color: var(--text-subdued); }
    .sankey-skeleton { height: 400px; }

    .bars-legend { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; margin-bottom: -6px; }
    .bars-legend .small { margin-left: auto; }
    .bar-group.partial .bar { opacity: 0.55; }

    .report-table { width: 100%; font-size: 13.5px; }
    .report-table th { text-align: left; font-size: 12px; font-weight: var(--font-weight-medium); color: var(--text-secondary); }
    .report-table .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .report-table .strong, .strong { font-weight: var(--font-weight-semibold); }
    .report-table tr.highlight td { background-color: color-mix(in oklab, var(--color-violet-500) 10%, transparent); }
    .month-cell::first-letter { text-transform: uppercase; }
    .pill { margin-left: 8px; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: var(--font-weight-medium);
      color: var(--text-secondary); background-color: var(--color-surface-inset); }
    .rate-cell { display: inline-flex; align-items: center; justify-content: flex-end; gap: 8px; }
    .rate-bar { width: 56px; height: 5px; overflow: hidden; border-radius: 999px; background-color: var(--color-surface-inset); }
    .rate-bar span { display: block; height: 100%; background-color: var(--color-violet-500); }
    .row-link { display: inline-flex; align-items: center; gap: 6px; color: var(--text-primary); font-weight: var(--font-weight-medium); }
    .row-link:hover { text-decoration: underline; }

    /* Shared rows */
    .cat-icon { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 10px; font-size: 15px;
      color: var(--tone); background-color: color-mix(in srgb, var(--tone) 14%, transparent); }
    .breakdown-bar { height: 6px; overflow: hidden; border-radius: 999px; background-color: var(--color-container-inset); }
    .breakdown-bar span { display: block; height: 100%; border-radius: inherit; }
    .breakdown-amount { text-align: right; font-variant-numeric: tabular-nums; font-weight: var(--font-weight-semibold); }

    /* Merchants and tags */
    .count-list { display: flex; flex-direction: column; }
    .count-row { display: grid; grid-template-columns: 32px minmax(10rem, 1fr) 4rem 4rem minmax(6rem, auto) minmax(7rem, auto);
      align-items: center; gap: 14px; padding: 9px 6px; border-bottom: 1px solid var(--border-secondary); font-size: 14px; }
    .count-row:last-child { border-bottom: 0; }
    .count-row--link { color: inherit; text-decoration: none; border-radius: 8px; transition: background-color 120ms ease; }
    .count-row--link:hover { background-color: var(--color-container-inset); }
    .count-row--link:hover .count-name strong { text-decoration: underline; }
    .count-row--head { padding-top: 0; font-size: 12px; color: var(--text-secondary); }
    .count-row .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .count-name { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
    .count-name strong { font-weight: var(--font-weight-medium); }
    .count-name small { font-size: 12px; }
    .count-name .breakdown-bar { height: 4px; max-width: 22rem; }
    .count-logo { width: 28px; height: 28px; border-radius: 8px; object-fit: cover; background-color: var(--color-white, #fff); }
    .count-avatar { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; font-size: 12px; font-weight: var(--font-weight-semibold);
      color: var(--tone); background-color: color-mix(in srgb, var(--tone) 15%, transparent); }
    .count-avatar--tag, .count-avatar--none { font-size: 14px; }
    .count-avatar--none { color: var(--text-subdued); background-color: var(--color-surface-inset); }

    /* Net worth */
    .balance-split { display: flex; height: 10px; gap: 3px; overflow: hidden; border-radius: 999px; }
    .balance-split-assets { background-color: var(--amount-in); }
    .balance-split-debts { background-color: var(--amount-out); }
    .group-title { display: flex; align-items: center; gap: 8px; margin-bottom: -6px; font-size: 13px; font-weight: var(--font-weight-semibold);
      text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-secondary); }
    .dot { width: 8px; height: 8px; border-radius: 999px; }
    .dot--in { background-color: var(--amount-in); }
    .dot--out { background-color: var(--amount-out); }
    .nw-groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); gap: 12px 32px; }
    .nw-groups > div { display: flex; flex-direction: column; gap: 4px; }
    .nw-groups .group-title { margin-bottom: 4px; }
    .nw-row { display: grid; grid-template-columns: 32px minmax(8rem, 1fr) minmax(3rem, 0.8fr) minmax(7rem, auto); align-items: center; gap: 12px;
      padding: 8px 0; border-bottom: 1px solid var(--border-secondary); }
    .nw-row:last-child { border-bottom: 0; }

    /* Investments */
    .flow-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 12px; }
    .flow-tile { display: flex; align-items: flex-start; gap: 12px; padding: 12px 14px; border-radius: 12px;
      background-color: color-mix(in oklab, var(--tone) 7%, var(--color-container)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 18%, transparent); }
    .flow-tile > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .flow-tile span { font-size: 12px; color: var(--text-secondary); }
    .flow-tile strong { font-size: 18px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .flow-tile small { font-size: 11.5px; color: var(--text-subdued); }
    .flow-icon { display: grid; place-items: center; flex-shrink: 0; width: 32px; height: 32px; border-radius: 10px; font-size: 16px;
      color: var(--tone) !important; background-color: color-mix(in oklab, var(--tone) 16%, transparent); }

    /* Household */
    .household-toggle { display: flex; align-items: center; gap: 10px; align-self: flex-start; padding: 8px 12px; border-radius: 12px;
      background-color: var(--color-surface-inset); cursor: pointer; }
    .household-toggle span { display: flex; flex-direction: column; font-size: 13px; }
    .household-toggle strong { font-weight: var(--font-weight-medium); }
    .household-toggle small { font-size: 12px; color: var(--text-secondary); }
    .home-card { display: flex; flex-direction: column; gap: 12px; padding: 14px; border-radius: 12px; background-color: var(--color-surface-inset); }
    .home-card .mini-totals > div { background-color: var(--color-container); }
    .home-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    .home-name { font-size: 15px; }

    @media (max-width: 760px) {
      .count-row { grid-template-columns: 28px 1fr auto; }
      .count-row > .num:not(:last-child) { display: none; }
      .nw-row { grid-template-columns: 32px 1fr auto; }
      .nw-row .breakdown-bar { display: none; }
      .hide-sm { display: none; }
      .period-nav { margin-left: 0; }
      .bars-legend .small { display: none; }
    }

    @media print {
      .period-nav button, .page-header .button, .segmented button:not(.active), .report-caret { display: none; }
    }
  `,
})
export class ReportsPage {
  private readonly reports = inject(Reports);
  private readonly tx = inject(Transactions);
  private readonly finance = inject(Finance);
  private readonly phase3 = inject(Phase3);
  private readonly session = inject(Session);
  private readonly settings = inject(SettingsApi);
  protected readonly Number = Number;
  protected readonly String = String;
  protected readonly periodTypes = PERIOD_TYPES;
  protected readonly sections = new Disclosures('reports-sections');
  /** Section order: the user's preference, shared with the classic reports. */
  private readonly layout = new SectionLayout<ReportSectionKey>('reports-layout', DEFAULT_REPORT_ORDER);
  protected readonly defaultOrder = DEFAULT_REPORT_ORDER;
  protected readonly arranging = signal(false);
  protected readonly savingLayout = signal(false);
  /** The saved preference as is, to keep the keys only classic knows. */
  private storedOrder: string[] = [];

  protected readonly period = signal<ReportPeriod>(periodFor('monthly'));
  /** The family's month start day (classic custom months); null until known. */
  protected readonly startDay = signal<number | null>(null);
  protected readonly flow = signal<Flow>('expenses');
  protected readonly selectedMonth = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  protected readonly activity = signal<ActivityReport | null>(null);
  protected readonly cashFlow = signal<CashFlow | null>(null);
  protected readonly trend = signal<SpendingTrend | null>(null);
  protected readonly summary = signal<MonthlySummaryReport | null>(null);
  protected readonly merchants = signal<CountBreakdown | null>(null);
  protected readonly tags = signal<CountBreakdown | null>(null);
  protected readonly investments = signal<InvestmentSummary | null>(null);
  protected readonly shared = signal<SharedExpenses | null>(null);
  protected readonly netWorth = signal<{ points: BalancePoint[]; currency: string } | null>(null);
  protected readonly snapshot = signal<NetWorthSnapshot | null>(null);
  protected readonly householdReports = signal<HouseholdReport[]>([]);

  protected readonly label = computed(() => periodLabel(this.period()));
  protected readonly startInput = computed(() => isoDate(this.period().start));
  protected readonly endInput = computed(() => isoDate(this.period().end));
  protected readonly trendAvailable = computed(() => periodDays(this.period()) <= 92);
  protected readonly canGoForward = computed(() => this.period().end < this.todayStart());
  protected readonly flowLabel = computed(() => (this.flow() === 'expenses' ? 'Gastos' : 'Ingresos'));
  /** Month shown in the Sankey: the period's last month, never after the current one. */
  private readonly flowMonth = computed(() => {
    const end = this.cappedEnd(this.period());
    return new Date(end.getFullYear(), end.getMonth(), 1);
  });
  protected readonly cashFlowMonth = computed(() => longMonth.format(this.flowMonth()));
  protected readonly bars = computed(() => monthBars(this.summary()?.months ?? []));
  protected readonly reversedMonths = computed(() => [...(this.summary()?.months ?? [])].reverse());

  /** Investments appear once the family has an investment account, so the page doesn't jump. */
  protected readonly showInvestments = computed(() =>
    this.finance.allAccounts().some((account) => account.account_type === 'investment' || account.account_type === 'crypto'),
  );
  /** Reports add the user's share of household expenses (a per-browser choice). */
  protected readonly includeHousehold = storedSignal('reports-include-household', false);
  protected readonly householdAccounts = computed(() => this.finance.allAccounts().filter((account) => account.household));
  protected readonly showHousehold = computed(() => this.householdAccounts().length > 0 || !!this.shared()?.debt.has_data);

  /** Sections shown, in the user's order (investments and household only when they apply). */
  protected readonly visibleSections = computed(() =>
    this.layout.order().filter((key) => (key === 'investments' ? this.showInvestments() : key === 'household' ? this.showHousehold() : true)),
  );
  protected readonly arrangeItems = computed<ArrangeItem[]>(() => {
    const meta = new Map(REPORT_SECTIONS.map((section) => [section.key, section]));
    return this.visibleSections().map((key) => meta.get(key)!);
  });

  protected readonly households = computed<MyHousehold[]>(() => {
    const me = this.session.user()?.id;
    if (!me) return [];
    return this.householdReports().flatMap((report) => {
      const mine = report.members.find((member) => member.user_id === me);
      if (!mine) return [];
      const categories = report.categories
        .map((row) => ({ name: row.category_name ?? 'Sin categoría', mine: Number(row.shares?.[me] ?? 0), total: Number(row.amount) }))
        .filter((row) => row.mine !== 0)
        .sort((a, b) => b.mine - a.mine);
      return [
        {
          report,
          share: Number(mine.share),
          common: Number(mine.contributed_common ?? mine.contributed),
          specific: Number(mine.contributed_specific ?? 0),
          pending: Number(mine.common_fund?.pending ?? 0),
          ahead: Number(mine.common_fund?.ahead ?? 0),
          categories,
        },
      ];
    });
  });

  protected readonly netWorthChange = computed(() => {
    const series = this.netWorth();
    if (!series || series.points.length < 2) return null;
    const cents = series.points.at(-1)!.cents - series.points[0].cents;
    return { cents, text: formatMoney(cents, series.currency, { sign: true }) };
  });
  protected readonly netWorthTone = computed(() => {
    const cents = this.netWorthChange()?.cents ?? 0;
    return cents > 0 ? 'positive' : cents < 0 ? 'negative' : 'neutral';
  });

  private readonly merchantLogos = computed(() => new Map(this.tx.merchants().map((merchant) => [merchant.id, merchant.logo_url])));
  private readonly tagColors = computed(() => new Map(this.tx.tags().map((tag) => [tag.id, tag.color])));

  private generation = 0;
  private summaryEnd: string | null = null;

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
    void this.reports
      .netWorthSnapshot()
      .then((value) => this.snapshot.set(value))
      .catch(() => undefined);
    void this.settings
      .preferences()
      .then((prefs) => {
        this.storedOrder = prefs.reports_section_order ?? [];
        this.layout.apply(reportOrderFromStored(this.storedOrder));
      })
      .catch(() => undefined);
    void this.settings
      .family()
      .then((family) => this.useStartDay(family.month_start_day || 1))
      .catch(() => this.useStartDay(1));
    effect(() => {
      const period = this.period();
      this.includeHousehold();
      if (this.startDay() === null) return;
      untracked(() => this.load(period));
    });
    // Household reports follow the period and the list of household accounts.
    effect(() => {
      const period = this.period();
      if (this.startDay() === null) return;
      const accounts = this.householdAccounts().map((account) => account.id);
      untracked(() => this.loadHouseholds(period, accounts));
    });
  }

  // ── Period controls ──────────────────────────────────────────

  protected choose(type: ReportPeriodType): void {
    const current = this.period();
    this.period.set(type === 'custom' ? { type, start: current.start, end: current.end } : periodFor(type, new Date(), undefined, this.startDay() ?? 1));
  }

  private useStartDay(day: number): void {
    const type = this.period().type;
    if (type !== 'custom') this.period.set(periodFor(type, new Date(), undefined, day));
    this.startDay.set(day);
  }

  protected step(direction: -1 | 1): void {
    if (direction === 1 && !this.canGoForward()) return;
    this.period.set(shiftPeriod(this.period(), direction, this.startDay() ?? 1));
  }

  protected setCustom(start: string | null, end: string | null): void {
    const current = this.period();
    const next = { type: 'custom' as const, start: start ? parseDate(start) : current.start, end: end ? parseDate(end) : current.end };
    if (next.start > next.end) return;
    this.period.set(next);
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"], dialog')) return;
    if (event.key === 'ArrowLeft') this.step(-1);
    else if (event.key === 'ArrowRight') this.step(1);
  }

  /** Saves a new order of the visible sections; hidden ones (no investments yet…) keep their place. */
  protected async saveLayout(visible: string[]): Promise<void> {
    const order = mergeOrder(visible as ReportSectionKey[], this.layout.order());
    this.savingLayout.set(true);
    try {
      const prefs = await this.settings.updatePreferences({ reports_section_order: reportOrderToStored(order, this.storedOrder) });
      this.storedOrder = prefs.reports_section_order ?? [];
      this.layout.apply(order);
      this.arranging.set(false);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.savingLayout.set(false);
    }
  }

  /** The period of the printable report, opened in a new tab like classic. */
  protected printQuery(): Record<string, string> {
    const period = this.period();
    return { type: period.type, start: isoDate(period.start), end: isoDate(period.end) };
  }

  // ── Formatting ───────────────────────────────────────────────

  protected amount(value: string | null | undefined, currency: string): string {
    return formatMoney(Math.round(Number(value ?? 0) * minorUnits(currency)), currency);
  }

  protected signedAmount(value: string | null | undefined, currency: string): string {
    return formatMoney(Math.round(Number(value ?? 0) * minorUnits(currency)), currency, { sign: true });
  }

  protected money(value: { amount: string; currency: string }): string {
    return this.amount(value.amount, value.currency);
  }

  protected signedMoney(value: { amount: string; currency: string }): string {
    return this.signedAmount(value.amount, value.currency);
  }

  protected change(value: string | null): string | null {
    return changeLabel(value);
  }

  /** Higher income is good; higher expenses are bad. */
  protected tone(value: string | null, higherIsGood: boolean): 'good' | 'bad' | 'flat' {
    const number = Number(value ?? 0);
    if (!number) return 'flat';
    return number > 0 === higherIsGood ? 'good' : 'bad';
  }

  protected adjusted(data: ActivityReport): boolean {
    return Number(data.adjusted_expenses.amount) !== Number(data.current.expenses.amount);
  }

  protected previousSavings(data: ActivityReport): string {
    const value = Number(data.previous.income.amount) - Number(data.previous.expenses.amount);
    return this.amount(String(value), data.currency);
  }

  private savingsRatio(data: ActivityReport): number | null {
    const income = Number(data.current.income.amount);
    return income > 0 ? (Number(data.net_savings.amount) / income) * 100 : null;
  }

  protected savingsRate(data: ActivityReport): string {
    const ratio = this.savingsRatio(data);
    return ratio === null ? '—' : this.rate(String(ratio));
  }

  protected clamp(value: string | null): number {
    return Math.max(0, Math.min(100, Number(value ?? 0)));
  }

  protected rate(value: string | null): string {
    if (value === null || value === undefined) return '—';
    return `${Number(value).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  }

  protected percent(value: string): string {
    return `${Number(value).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  }

  protected trendPercent(trend: ReturnTrend): string {
    return trend.percent === null || !Number.isFinite(Number(trend.percent)) ? '—' : trend.percent_formatted;
  }

  protected netFlow(data: InvestmentSummary): string {
    const value = Number(data.totals.contributions.amount) - Number(data.totals.withdrawals.amount);
    return this.signedAmount(String(value), data.totals.contributions.currency);
  }

  protected dividendsAndInterest(data: InvestmentSummary): string {
    return this.amount(String(Number(data.totals.dividends.amount) + Number(data.totals.interest.amount)), data.totals.dividends.currency);
  }

  protected taxLabel(value: string): string {
    return ({ tax_deferred: 'Diferido', tax_exempt: 'Exento', tax_advantaged: 'Ventaja fiscal' } as Record<string, string>)[value] ?? value;
  }

  protected accountName(id: string): string {
    return this.finance.allAccounts().find((account) => account.id === id)?.name ?? 'Cuenta';
  }

  protected monthName(value: string): string {
    return longMonth.format(parseDate(value));
  }

  protected short(value: string): string {
    return shortMonth.format(parseDate(value)).replace('.', '');
  }

  protected initial(name: string | null): string {
    return (name ?? '').trim().charAt(0).toUpperCase() || '?';
  }

  /** Movements without merchant come in a row without name. */
  protected countName(row: CountRow, kind: 'merchant' | 'tag'): string {
    return row.name || (kind === 'merchant' ? 'Sin comercio' : 'Sin nombre');
  }

  private static readonly RANK_TONES = [
    'var(--color-blue-500)', 'var(--color-violet-500)', 'var(--color-green-500)', 'var(--color-orange-500)',
    'var(--color-indigo-500)', 'var(--color-yellow-500)', 'var(--color-red-500)',
  ];

  protected rankTone(index: number): string {
    return ReportsPage.RANK_TONES[index % ReportsPage.RANK_TONES.length];
  }

  /** Transactions behind a merchant or tag row: same period and flow (null for rows without one). */
  protected movementsLink(kind: 'merchant' | 'tag', row: CountRow): Params | null {
    const id = kind === 'merchant' ? row.merchant_id : row.tag_id;
    if (!id) return null;
    const period = this.period();
    const end = this.cappedEnd(period);
    return filtersToParams({
      ...emptyFilters(),
      [kind === 'merchant' ? 'merchantIds' : 'tagIds']: [id],
      types: [this.flow() === 'expenses' ? 'expense' : 'income'],
      period: 'custom',
      from: isoDate(period.start),
      to: isoDate(end < period.start ? period.start : end),
    });
  }

  protected merchantLogo(row: CountRow): string | null {
    return row.merchant_id ? (this.merchantLogos().get(row.merchant_id) ?? null) : null;
  }

  protected tagColor(row: CountRow): string {
    return (row.tag_id && this.tagColors().get(row.tag_id)) || 'var(--color-gray-400)';
  }

  protected relativeTo(rows: CountRow[], row: CountRow): number {
    const max = Math.max(1, ...rows.map((item) => Number(item.amount)));
    return (Number(row.amount) / max) * 100;
  }

  protected weightOf(rows: CountRow[], row: CountRow): string {
    if (row.weight !== undefined && row.weight !== null) return this.percent(String(row.weight));
    const total = rows.reduce((sum, item) => sum + Number(item.amount), 0);
    return total > 0 ? this.percent(String((Number(row.amount) / total) * 100)) : '—';
  }

  protected groupColor(group: NetWorthGroup): string {
    return group.color || ACCOUNT_TYPE_STYLE[group.key]?.color || 'var(--color-gray-400)';
  }

  protected groupName(group: NetWorthGroup): string {
    return ACCOUNT_TYPE_LABELS[group.key] ?? group.name;
  }

  protected groupIcon(group: NetWorthGroup): string {
    return ACCOUNT_TYPE_STYLE[group.key]?.icon ?? 'wallet';
  }

  protected shareValue(value: string, total: string): number {
    const sum = Number(total);
    return sum > 0 ? Math.min(100, (Number(value) / sum) * 100) : 0;
  }

  protected share(value: string, total: string): string {
    return this.percent(String(this.shareValue(value, total)));
  }

  // ── Loading ──────────────────────────────────────────────────

  private todayStart(): Date {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  private cappedEnd(period: ReportPeriod): Date {
    const today = this.todayStart();
    return period.end > today ? today : period.end;
  }

  private loadHouseholds(period: ReportPeriod, accountIds: string[]): void {
    if (!accountIds.length) {
      this.householdReports.set([]);
      return;
    }
    const generation = this.generation;
    const end = this.cappedEnd(period);
    Promise.all(
      accountIds.map((id) => this.phase3.householdReport(id, period.start, end < period.start ? period.start : end).catch(() => null)),
    ).then((reports) => {
      if (generation === this.generation) this.householdReports.set(reports.filter((report): report is HouseholdReport => !!report));
    });
  }

  private load(period: ReportPeriod): void {
    const generation = ++this.generation;
    this.error.set(null);
    this.selectedMonth.set(null);
    for (const target of [this.activity, this.cashFlow, this.trend, this.merchants, this.tags, this.investments, this.shared, this.netWorth] as WritableSignal<unknown>[]) {
      target.set(null);
    }
    const end = this.cappedEnd(period);
    const range: ReportPeriod = { ...period, end: end < period.start ? period.start : end };
    const run = <T>(signal: WritableSignal<T | null>, request: () => Promise<T>, quiet = false) => {
      request()
        .then((value) => {
          if (generation === this.generation) signal.set(value);
        })
        .catch((err: unknown) => {
          if (generation !== this.generation) return;
          if (!quiet) this.error.set(errorMessage(err));
        });
    };

    run(this.activity, () => this.reports.activity(period, this.includeHousehold()));
    run(this.cashFlow, () => this.reports.cashFlow(this.flowMonth()));
    if (periodDays(period) <= 92) run(this.trend, () => this.reports.spendingTrend(period));
    run(this.merchants, () => this.reports.merchants(period));
    run(this.tags, () => this.reports.tags(period));
    run(this.investments, () => this.reports.investments(period), true);
    run(this.shared, () => this.reports.sharedExpenses(period), true);

    // Net worth over the period (at least 30 days so short periods still draw a line, at most 731).
    const minStart = new Date(range.end.getFullYear(), range.end.getMonth(), range.end.getDate() - 30);
    const maxStart = new Date(range.end.getFullYear(), range.end.getMonth(), range.end.getDate() - 730);
    const nwStart = range.start > minStart ? minStart : range.start < maxStart ? maxStart : range.start;
    run(this.netWorth, async () => {
      const series = await this.reports.netWorth(nwStart, range.end);
      const units = minorUnits(series.currency);
      return {
        currency: series.currency,
        points: series.points.map((point) => ({ date: point.date, cents: Math.round(Number(point.value.amount) * units) })),
      };
    });

    // The 12-month trend ends at the period's last month; reload only when that month changes.
    const summaryEnd = isoDate(new Date(end.getFullYear(), end.getMonth(), 1));
    if (summaryEnd !== this.summaryEnd) {
      this.summaryEnd = summaryEnd;
      this.summary.set(null);
      this.reports
        .monthlySummary(12, end)
        .then((value) => {
          if (this.summaryEnd === summaryEnd) this.summary.set(value);
        })
        .catch((err: unknown) => {
          if (this.summaryEnd === summaryEnd) {
            this.summaryEnd = null;
            this.error.set(errorMessage(err));
          }
        });
    }
  }
}
