import { Component, type WritableSignal, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { isoDate, minorUnits, parseDate } from '../core/format';
import { type HouseholdReport, Households } from '../core/household';
import type { ReportMonth } from '../core/planning';
import { Disclosures } from '../core/prefs';
import {
  type ActivityReport,
  type CashFlow,
  type CountBreakdown,
  type InvestmentSummary,
  type MonthlySummaryReport,
  type NetWorthSnapshot,
  PERIOD_TYPES,
  type ReportPeriod,
  type ReportPeriodType,
  Reports,
  type SharedExpenses,
  type SpendingTrend,
  periodDays,
  periodFor,
  periodLabel,
  shiftPeriod,
} from '../core/reports';
import { Session } from '../core/session';
import { SettingsApi } from '../core/settings';
import { Transactions } from '../core/transactions';
import type { BalancePoint } from '../shared/balance-chart';
import { Icon } from '../shared/icon';
import { ReportSankey, ReportSpendingTrend } from '../shared/report-charts';
import { type ArrangeItem, SectionArranger } from '../shared/section-arranger';
import { SectionLayout, mergeOrder } from '../shared/section-order';
import { ReportBreakdown } from './reports/report-breakdown';
import { amount, money, signedAmount, signedMoney } from './reports/format';
import { ReportCounts } from './reports/report-counts';
import { ReportHousehold } from './reports/report-household';
import { ReportInvestments } from './reports/report-investments';
import { ReportNetWorth } from './reports/report-net-worth';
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


@Component({
  selector: 'relay-reports',
  imports: [FormsModule, NgTemplateOutlet, RouterLink, Icon, ReportSankey, ReportSpendingTrend, ReportBreakdown, ReportCounts, ReportNetWorth, ReportInvestments, ReportHousehold, SectionArranger],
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
    <div class="report-kpis" [class.report-kpis--without-shared]="!sharedExpenses()">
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
        </section>
        <section class="report-kpi" style="--tone: var(--color-indigo-500)">
          <p class="report-kpi-label"><span class="report-kpi-icon"><relay-icon name="piggy-bank" /></span>Ahorro neto</p>
          <p class="report-kpi-value privacy-sensitive" [class.amount--income]="Number(data.net_savings.amount) > 0"
            [class.amount--debt]="Number(data.net_savings.amount) < 0">{{ amount(data.net_savings.amount, data.currency) }}</p>
          <p class="report-kpi-foot">
            <span class="delta-chip" title="Tasa de ahorro sobre los ingresos">{{ savingsRate(data.current.income.amount, data.net_savings.amount) }}</span>
            <span class="muted privacy-sensitive">{{ sharedExpenses() && adjusted(data) ? 'Ajustado ' + amount(data.adjusted_savings.amount, data.currency) : 'Anterior ' + previousSavings(data) }}</span>
          </p>
        </section>
        <section class="report-kpi" style="--tone: var(--color-blue-500)">
          <p class="report-kpi-label"><span class="report-kpi-icon"><relay-icon [name]="Number(data.current.investment_return.amount) < 0 ? 'trending-down' : 'chart-line'" /></span>Rendimiento de inversiones</p>
          <p class="report-kpi-value privacy-sensitive" [class.amount--income]="Number(data.current.investment_return.amount) > 0"
            [class.amount--debt]="Number(data.current.investment_return.amount) < 0">{{ signedAmount(data.current.investment_return.amount, data.currency) }}</p>
          <p class="report-kpi-foot"><span class="muted privacy-sensitive">Anterior {{ signedAmount(data.previous.investment_return.amount, data.currency) }}</span></p>
        </section>
        @if (sharedExpenses()) {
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
            } @else if (sharedFailed()) {
              <p class="report-kpi-value muted">—</p>
              <p class="report-kpi-foot"><span class="muted">No disponible</span></p>
            } @else {
              <p class="skeleton report-kpi-skeleton"></p><p class="skeleton skeleton-line short"></p>
            }
          </section>
        }
      } @else {
        @for (item of [1, 2, 3, 4, 5, 6].slice(0, sharedExpenses() ? 6 : 4); track item) {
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
      <ng-container *ngTemplateOutlet="head; context: { key: 'flow', icon: 'waves', tone: 'var(--color-blue-500)', title: 'Flujo de caja', subtitle: cashFlowPeriodLabel() }" />
      @if (sections.isOpen('flow')) {
        @if (cashFlow(); as flow) {
          @let totals = flow.sankey;
          <div class="mini-totals">
            <div><span>Entradas</span><strong class="amount--income privacy-sensitive">{{ amount(totals.income, flow.currency) }}</strong></div>
            <div><span>Salidas</span><strong class="amount--debt privacy-sensitive">{{ amount(totals.spending, flow.currency) }}</strong></div>
            <div><span>Neto</span><strong class="privacy-sensitive" [class.amount--income]="Number(totals.net_savings) > 0"
              [class.amount--debt]="Number(totals.net_savings) < 0">{{ signedAmount(totals.net_savings, flow.currency) }}</strong></div>
            <div><span>Tasa de ahorro</span><strong>{{ savingsRate(totals.income, totals.net_savings) }}</strong></div>
          </div>
          @if (totals.nodes.length) {
            <relay-report-sankey [nodes]="totals.nodes" [links]="totals.links" [currency]="flow.currency" />
          } @else {
            <p class="chart-empty muted">Sin movimientos en este periodo.</p>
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
      <ng-container *ngTemplateOutlet="head; context: { key: 'trend', icon: 'chart-area', tone: 'var(--amount-out)', title: 'Gasto acumulado' }" />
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
              @if (data.average?.length) {<span class="legend-line legend-line--average">{{ averageLabel(data) }}</span>}
            </div>
          </div>
          <relay-report-spending-trend [current]="data.current" [previous]="data.previous" [average]="data.average"
            [averageLabel]="averageLabel(data)" [currency]="data.currency" />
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
      <ng-container *ngTemplateOutlet="head; context: { key: 'months', icon: 'chart-column', tone: 'var(--color-violet-500)', title: 'Tendencias', subtitle: '12 meses hasta ' + trendMonth() }" />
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
          </div>
          <div class="bars bars--wide" role="list">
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
      <ng-container *ngTemplateOutlet="head; context: { key: 'breakdown', icon: 'shapes', tone: 'var(--color-orange-500)', title: 'Desglose de movimientos' }" />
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
      <ng-container *ngTemplateOutlet="head; context: { key: 'merchants', icon: 'store', tone: 'var(--color-green-500)', title: 'Comercios', flowToggle: true }" />
      @if (sections.isOpen('merchants')) {
        @if (merchants(); as report) {
          <relay-report-counts kind="merchant" [rows]="report[flow()]" [currency]="report.currency" [flow]="flow()" [period]="coveredDays()" />
        } @else {
          @for (row of [1, 2, 3, 4]; track row) {<p class="skeleton skeleton-row"></p>}
        }
      }
    </section>
    </ng-template>

    <!-- ── Etiquetas ───────────────────────────────────────── -->
    <ng-template #tagsSection>
    <section class="card report">
      <ng-container *ngTemplateOutlet="head; context: { key: 'tags', icon: 'tags', tone: 'var(--color-yellow-500)', title: 'Etiquetas', flowToggle: true }" />
      @if (sections.isOpen('tags')) {
        @if (tags(); as report) {
          <relay-report-counts kind="tag" [rows]="report[flow()]" [currency]="report.currency" [flow]="flow()" [period]="coveredDays()" />
        } @else {
          @for (row of [1, 2, 3]; track row) {<p class="skeleton skeleton-row"></p>}
        }
      }
    </section>
    </ng-template>

    <!-- ── Patrimonio neto ─────────────────────────────────── -->
    <ng-template #networthSection>
    <section class="card report">
      <ng-container *ngTemplateOutlet="head; context: { key: 'networth', icon: 'scale', tone: 'var(--color-indigo-500)', title: 'Patrimonio neto' }" />
      @if (sections.isOpen('networth')) {
        <relay-report-net-worth [snapshot]="snapshot()" [series]="netWorth()" />
      }
    </section>
    </ng-template>

    <!-- ── Inversiones ─────────────────────────────────────── -->
    <ng-template #investmentsSection>
    @if (showInvestments()) {
      <section class="card report">
        <ng-container *ngTemplateOutlet="head; context: { key: 'investments', icon: 'chart-line', tone: 'var(--color-blue-500)', title: 'Inversiones' }" />
        @if (sections.isOpen('investments')) {
          <relay-report-investments [data]="investments()" [failed]="investmentsFailed()" />
        }
      </section>
    }
    </ng-template>

    <!-- ── Hogar y gastos compartidos ──────────────────────── -->
    <ng-template #householdSection>
    @if (showHousehold()) {
      <section class="card report">
        <ng-container *ngTemplateOutlet="head; context: { key: 'household', icon: 'users', tone: 'var(--color-orange-500)', title: sharedExpenses() ? 'Hogar y gastos compartidos' : 'Hogar' }" />
        @if (sections.isOpen('household')) {
          <relay-report-household [reports]="householdReports()" [shared]="shared()" />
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
          <span class="report-title"><h2>{{ title }}</h2>@if (subtitle) {<small>{{ subtitle }}</small>}</span>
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

  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; container-type: inline-size; }
    .header-actions { display: flex; gap: 8px; }
    .header-actions .button.active { border-color: var(--color-indigo-500); color: var(--color-indigo-500); }
    .report-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .report-kpis--without-shared { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    @container (min-width: 860px) { .report-kpis--without-shared { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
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

    .legend-cell { justify-content: center; gap: 6px !important; }
    .legend-line { font-size: 12px; color: var(--text-secondary); }
    .legend-line::before { content: ''; display: inline-block; width: 16px; height: 0; margin-right: 6px; vertical-align: middle; border-top: 2px solid; }
    .legend-line--current::before { border-color: var(--amount-out); }
    .legend-line--previous::before { border-top-style: dashed; border-color: var(--text-subdued); }
    .legend-line--average::before { border-top-style: dotted; border-top-width: 3px; border-color: var(--color-blue-500); }
    .sankey-skeleton { height: 400px; }

    .bars-legend { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; margin-bottom: -6px; }
    .bar-group.partial .bar { opacity: 0.55; }
    /* Twelve months filling the card: wide bars, little room between months. */
    .bars--wide { gap: 4px; }
    .bars--wide .bar-group { padding: 6px 3px 0; }
    .bars--wide .bar-pair { gap: 3px; }
    .bars--wide .bar { width: calc(50% - 1.5px); max-width: 2.5rem; border-radius: 4px 4px 0 0; }
    @container (max-width: 520px) { .bars--wide { gap: 2px; } .bars--wide .bar-group { padding: 4px 1px 0; } .bars--wide .bar-pair { gap: 2px; } }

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

    @media (max-width: 760px) {
      .hide-sm { display: none; }
      .period-nav { margin-left: 0; }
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
  private readonly householdsApi = inject(Households);
  private readonly session = inject(Session);
  private readonly settings = inject(SettingsApi);
  /** Ajustes · Gastos compartidos: off hides the adjusted and shared figures (the data stays). */
  protected readonly sharedExpenses = this.session.sharedExpenses;
  protected readonly Number = Number;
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
  /** Optional sections whose request failed: they show «No disponible» instead of a skeleton. */
  protected readonly investmentsFailed = signal(false);
  protected readonly sharedFailed = signal(false);
  protected readonly netWorth = signal<{ points: BalancePoint[]; currency: string } | null>(null);
  protected readonly snapshot = signal<NetWorthSnapshot | null>(null);
  protected readonly householdReports = signal<HouseholdReport[]>([]);

  protected readonly label = computed(() => periodLabel(this.period()));
  protected readonly startInput = computed(() => isoDate(this.period().start));
  protected readonly endInput = computed(() => isoDate(this.period().end));
  protected readonly trendAvailable = computed(() => periodDays(this.period()) <= 92);
  protected readonly canGoForward = computed(() => this.period().end < this.todayStart());
  protected readonly cashFlowPeriodLabel = computed(() => {
    const period = this.cashFlow()?.period;
    return period ? periodLabel({ type: 'monthly', start: parseDate(period.start_date), end: parseDate(period.end_date) }) : null;
  });
  /** The period up to today. */
  protected readonly coveredDays = computed(() => {
    const { start } = this.period();
    const end = this.cappedEnd(this.period());
    return { start, end: end < start ? start : end };
  });
  protected readonly trendMonth = computed(() => longMonth.format(this.cappedEnd(this.period())));
  protected readonly bars = computed(() => monthBars(this.summary()?.months ?? []));
  protected readonly reversedMonths = computed(() => [...(this.summary()?.months ?? [])].reverse());

  /** Investments appear once the family has an investment account, so the page doesn't jump. */
  protected readonly showInvestments = computed(() =>
    this.finance.allAccounts().some((account) => account.account_type === 'investment' || account.account_type === 'crypto'),
  );
  protected readonly householdAccounts = computed(() => this.finance.allAccounts().filter((account) => account.household));
  protected readonly showHousehold = computed(
    () => this.householdAccounts().length > 0 || (this.sharedExpenses() && !!this.shared()?.debt.has_data),
  );

  /** Sections shown, in the user's order (investments and household only when they apply). */
  protected readonly visibleSections = computed(() =>
    this.layout.order().filter((key) => (key === 'investments' ? this.showInvestments() : key === 'household' ? this.showHousehold() : true)),
  );
  protected readonly arrangeItems = computed<ArrangeItem[]>(() => {
    const meta = new Map(REPORT_SECTIONS.map((section) => [section.key, section]));
    return this.visibleSections().map((key) => meta.get(key)!);
  });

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

  protected readonly amount = amount;
  protected readonly signedAmount = signedAmount;
  protected readonly money = money;
  protected readonly signedMoney = signedMoney;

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

  protected savingsRate(income: string, savings: string): string {
    const total = Number(income);
    return this.rate(total > 0 ? String((Number(savings) / total) * 100) : null);
  }

  protected clamp(value: string | null): number {
    return Math.max(0, Math.min(100, Number(value ?? 0)));
  }

  protected rate(value: string | null): string {
    if (value === null || value === undefined) return '—';
    return `${Number(value).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  }

  /** Legend of the 12-month average line: fewer months when the history is shorter. */
  protected averageLabel(trend: SpendingTrend): string {
    const months = trend.average_periods ?? 12;
    return months >= 12 ? 'Media 12 meses' : `Media ${months} ${months === 1 ? 'mes' : 'meses'}`;
  }

  protected monthName(value: string): string {
    return longMonth.format(parseDate(value));
  }

  protected short(value: string): string {
    return shortMonth.format(parseDate(value)).replace('.', '');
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
      accountIds.map((id) => this.householdsApi.report(id, period.start, end < period.start ? period.start : end).catch(() => null)),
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
    this.investmentsFailed.set(false);
    this.sharedFailed.set(false);
    const end = this.cappedEnd(period);
    const range: ReportPeriod = { ...period, end: end < period.start ? period.start : end };
    // Optional sections pass `failed`: their error stays in the section, not in the page banner.
    const run = <T>(signal: WritableSignal<T | null>, request: () => Promise<T>, failed?: WritableSignal<boolean>) => {
      request()
        .then((value) => {
          if (generation === this.generation) signal.set(value);
        })
        .catch((err: unknown) => {
          if (generation !== this.generation) return;
          if (failed) failed.set(true);
          else this.error.set(errorMessage(err));
        });
    };

    run(this.activity, () => this.reports.activity(period));
    run(this.cashFlow, () => this.reports.cashFlow(end, this.startDay() ?? 1));
    if (periodDays(period) <= 92) run(this.trend, () => this.reports.spendingTrend(period));
    run(this.merchants, () => this.reports.merchants(period));
    run(this.tags, () => this.reports.tags(period));
    run(this.investments, () => this.reports.investments(period), this.investmentsFailed);
    run(this.shared, () => this.reports.sharedExpenses(period), this.sharedFailed);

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
