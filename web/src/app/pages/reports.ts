import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { formatMoney, minorUnits } from '../core/format';
import {
  type CategoryReport,
  type MonthlySummary,
  Planning,
  type ReportMonth,
  monthEnd,
  monthLabel,
  monthStart,
  toCents,
} from '../core/planning';
import { type BalancePoint, BalanceChart } from '../shared/balance-chart';
import { Icon } from '../shared/icon';

const shortMonth = new Intl.DateTimeFormat('es-ES', { month: 'short' });

/** Bar heights (0–100) for income and expenses on a shared scale. */
export function monthBars(months: readonly ReportMonth[]): { income: number; expenses: number }[] {
  const max = Math.max(1, ...months.flatMap((month) => [Number(month.income), Number(month.expenses)]));
  return months.map((month) => ({
    income: (Number(month.income) / max) * 100,
    expenses: (Number(month.expenses) / max) * 100,
  }));
}

@Component({
  selector: 'relay-reports',
  imports: [Icon, BalanceChart],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Últimos 12 meses</p>
        <h1>Informes</h1>
      </div>
      <a class="button button--secondary" [href]="classic">Informes completos <relay-icon name="external" /></a>
    </header>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    @if (summary(); as data) {
      <div class="stats">
        <section class="card stat">
          <p class="label">Ingresos medios</p>
          <p class="figure figure--positive">{{ money(data.averages.income, data.currency) }}</p>
        </section>
        <section class="card stat">
          <p class="label">Gastos medios</p>
          <p class="figure">{{ money(data.averages.expenses, data.currency) }}</p>
        </section>
        <section class="card stat">
          <p class="label">Ahorro medio</p>
          <p class="figure" [class.figure--debt]="Number(data.averages.net_savings) < 0">
            {{ money(data.averages.net_savings, data.currency) }}
            @if (data.averages.savings_rate !== null) {
              <small class="muted">({{ rate(data.averages.savings_rate) }})</small>
            }
          </p>
        </section>
      </div>

      <section class="card">
        <header class="card-header">
          <h2>Ingresos y gastos</h2>
          <span class="legend">
            <span class="legend-item legend-item--income">Ingresos</span>
            <span class="legend-item legend-item--expense">Gastos</span>
          </span>
        </header>
        <div class="bars" role="list">
          @for (month of data.months; track month.month; let i = $index) {
            <button type="button" class="bar-group" role="listitem" [class.active]="month.month === selected()"
              [attr.aria-label]="monthName(month.month) + ': ingresos ' + money(month.income, data.currency) + ', gastos ' + money(month.expenses, data.currency)"
              (click)="selected.set(month.month)">
              <span class="bar-pair">
                <span class="bar bar--income" [style.height.%]="bars()[i].income"></span>
                <span class="bar bar--expense" [style.height.%]="bars()[i].expenses"></span>
              </span>
              <span class="bar-label">{{ short(month.month) }}</span>
            </button>
          }
        </div>
        @if (selectedMonth(); as month) {
          <p class="bar-readout">
            <strong>{{ monthName(month.month) }}</strong>
            <span class="amount--income">+{{ money(month.income, data.currency) }}</span>
            <span>−{{ money(month.expenses, data.currency) }}</span>
            <span [class.amount--debt]="Number(month.net_savings) < 0">= {{ money(month.net_savings, data.currency) }}</span>
            @if (month.partial) {
              <span class="muted">(mes en curso)</span>
            }
          </p>
        }
      </section>
    } @else {
      <p class="skeleton chart-skeleton">&nbsp;</p>
    }

    <div class="grid-2">
      <section class="card">
        <header class="card-header">
          <h2>Gastos por categoría</h2>
          <span class="muted small">{{ selected() ? monthName(selected()!) : '' }}</span>
        </header>
        @if (categories(); as report) {
          <div class="category-bars">
            @for (row of report.expenses.slice(0, 12); track row.name) {
              <div class="category-bar">
                <span class="category-name">{{ row.name }}</span>
                <span class="category-amount">{{ money(row.amount, report.currency) }}</span>
                <span class="progress progress--thin"><span [style.width.%]="Number(row.weight)"></span></span>
              </div>
            } @empty {
              <p class="muted">Sin gastos en este mes.</p>
            }
          </div>
        } @else {
          @for (row of [1, 2, 3, 4]; track row) {
            <p class="skeleton skeleton-row">&nbsp;</p>
          }
        }
      </section>

      <section class="card">
        <header class="card-header"><h2>Patrimonio neto</h2></header>
        @if (netWorth(); as series) {
          <relay-balance-chart [points]="series.points" [currency]="series.currency" />
        } @else {
          <p class="skeleton chart-skeleton">&nbsp;</p>
        }
      </section>
    </div>
  `,
})
export class ReportsPage {
  private readonly planning = inject(Planning);
  protected readonly Number = Number;
  protected readonly summary = signal<MonthlySummary | null>(null);
  protected readonly categories = signal<CategoryReport | null>(null);
  protected readonly netWorth = signal<{ points: BalancePoint[]; currency: string } | null>(null);
  protected readonly selected = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly classic = classicUrl('/reports');
  protected readonly bars = computed(() => monthBars(this.summary()?.months ?? []));
  protected readonly selectedMonth = computed(() =>
    this.summary()?.months.find((month) => month.month === this.selected()),
  );

  constructor() {
    void this.load();
    effect(() => {
      const month = this.selected();
      if (month) untracked(() => void this.loadCategories(month));
    });
  }

  protected money(value: string | null, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency);
  }

  protected rate(value: string): string {
    return `${Number(value).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  }

  protected monthName(value: string): string {
    const [year, month] = value.split('-').map(Number);
    return monthLabel(new Date(year, month - 1, 1));
  }

  protected short(value: string): string {
    const [year, month] = value.split('-').map(Number);
    return shortMonth.format(new Date(year, month - 1, 1)).replace('.', '');
  }

  private async load(): Promise<void> {
    const now = new Date();
    try {
      const [summary, series] = await Promise.all([
        this.planning.monthlySummary(12, now),
        this.planning.netWorthSeries(monthStart(now, -11), now),
      ]);
      this.summary.set(summary);
      this.selected.set(summary.months.at(-1)?.month ?? null);
      const units = minorUnits(series.currency);
      this.netWorth.set({
        currency: series.currency,
        points: series.points.map((point) => ({ date: point.date, cents: toCents(point.value.amount, units) })),
      });
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private requested = 0;

  private async loadCategories(month: string): Promise<void> {
    const request = ++this.requested;
    const [year, index] = month.split('-').map(Number);
    const start = new Date(year, index - 1, 1);
    this.categories.set(null);
    try {
      const report = await this.planning.categoryReport(start, monthEnd(start));
      if (request === this.requested) this.categories.set(report);
    } catch (err) {
      if (request === this.requested) this.error.set(errorMessage(err));
    }
  }
}
