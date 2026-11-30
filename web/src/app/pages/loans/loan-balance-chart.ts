import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { errorMessage } from '../../core/api';
import { formatMoney, minorUnits, parseDate, shortDate } from '../../core/format';
import { type BalancePoint, type LoanPayoffChart, Loans, monthsLabel } from '../../core/loans';
import { toCents } from '../../core/planning';
import { Icon } from '../../shared/icon';
import { type ChartPoint, type ChartSeries, LoanChart } from './loan-chart';
import { TabIndicator } from '../../shared/tab-indicator';

/** The loan chart's periods, as classic Loan::PayoffChart::WINDOW_KEYS, with short Spanish labels. */
export const PAYOFF_PERIODS: { value: string; label: string }[] = [
  { value: 'current_month', label: 'Mes' },
  { value: 'last_90_days', label: '90 días' },
  { value: 'current_year', label: 'Este año' },
  { value: 'last_365_days', label: '1 año' },
  { value: 'last_5_years', label: '5 años' },
  { value: 'last_10_years', label: '10 años' },
  { value: 'all_time', label: 'Todo' },
];

/**
 * The points of a series inside [start, end], with its value carried to each
 * edge (interpolated) so a line crossing the window starts and ends on it.
 * Exported for tests.
 */
export function clipSeries(points: readonly BalancePoint[], start: string, end: string): ChartPoint[] {
  const time = (date: string) => parseDate(date).getTime();
  const at = (edge: string): ChartPoint | null => {
    const target = time(edge);
    for (let index = 1; index < points.length; index++) {
      const before = points[index - 1];
      const after = points[index];
      const from = time(before.date);
      const to = time(after.date);
      if (from < target && target < to) {
        const value = before.balance + ((after.balance - before.balance) * (target - from)) / (to - from);
        return { date: edge, value };
      }
    }
    return null;
  };
  const inside = points.filter((point) => point.date >= start && point.date <= end).map((point) => ({ date: point.date, value: point.balance }));
  const head = inside[0]?.date === start ? null : at(start);
  const tail = inside.at(-1)?.date === end ? null : at(end);
  return [...(head ? [head] : []), ...inside, ...(tail ? [tail] : [])];
}

/** The three lines classic draws: recorded debt, original contract and projection. Exported for tests. */
export function payoffSeries(chart: NonNullable<LoanPayoffChart['chart']>): ChartSeries[] {
  const { domain_start: start, domain_end: end } = chart;
  const series: ChartSeries[] = [
    { label: 'Deuda real', tone: 'primary', points: clipSeries(chart.actual, start, end) },
    { label: 'Según contrato', tone: 'muted', dashed: true, points: clipSeries(chart.scheduled, start, end) },
    { label: 'Previsión', tone: 'accent', dashed: true, points: clipSeries(chart.projected, start, end) },
  ];
  return series.filter((line) => line.points.length >= 2);
}

/** Classic loan balance chart: actual debt against the contract and the projection, over a chosen period. */
@Component({
  selector: 'relay-loan-balance-chart',
  imports: [Icon, LoanChart, TabIndicator],
  template: `
    <section class="card">
      <header class="card-header lb-head">
        <h2><relay-icon name="chart-line" />Evolución de la deuda</h2>
        <div class="segmented segmented--small" role="group" aria-label="Periodo" relayTabIndicator>
          @for (option of periods; track option.value) {
            <button type="button" [class.active]="period() === option.value" [attr.aria-pressed]="period() === option.value"
              (click)="period.set(option.value)">{{ option.label }}</button>
          }
        </div>
      </header>
      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      } @else if (data(); as payload) {
        @if (payload.chart; as chart) {
          <relay-loan-chart [series]="series()" [format]="money" [today]="chart.today" [floorZero]="true"
            label="Deuda real, según contrato y prevista" empty="No hay datos en este periodo." />
          <div class="loan-grid lb-facts">
            <div class="loan-tile"><span class="label">Fin según contrato</span><span class="figure">{{ optionalDate(chart.scheduled_payoff_date) }}</span></div>
            <div class="loan-tile"><span class="label">Fin previsto</span><span class="figure">{{ optionalDate(chart.projected_payoff_date) }}</span></div>
            @if (chart.months_saved) {
              <div class="loan-tile"><span class="label">Adelanto</span><span class="figure loan-good">{{ months(chart.months_saved) }}</span></div>
            }
            @if (chart.interest_saved) {
              <div class="loan-tile"><span class="label">Intereses ahorrados</span><span class="figure loan-good privacy-sensitive">{{ money(chart.interest_saved) }}</span></div>
            }
            @if (chart.balloon) {
              <div class="loan-tile"><span class="label">Pendiente al vencimiento</span><span class="figure loan-bad privacy-sensitive">{{ money(chart.balloon) }}</span></div>
            }
          </div>
        } @else {
          <p class="muted">Este préstamo no tiene un cuadro de amortización que dibujar.</p>
        }
      } @else {
        <p class="skeleton lb-skeleton">&nbsp;</p>
      }
    </section>
  `,
  styles: `
    .lb-head { flex-wrap: wrap; gap: 8px; }
    .lb-head h2 .icon { width: 16px; height: 16px; color: var(--text-secondary); }
    .lb-skeleton { height: 300px; }
    .lb-facts { margin-top: 4px; }
  `,
})
export class LoanBalanceChart {
  private readonly loans = inject(Loans);
  readonly loanId = input.required<string>();
  readonly currency = input.required<string>();
  /** Bumped by the page after a write, to redraw with the new figures. */
  readonly version = input(0);
  protected readonly periods = PAYOFF_PERIODS;
  protected readonly period = signal('all_time');
  protected readonly data = signal<LoanPayoffChart | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly months = monthsLabel;
  protected readonly series = computed(() => {
    const chart = this.data()?.chart;
    return chart ? payoffSeries(chart) : [];
  });
  protected readonly money = (value: number): string => {
    const currency = this.currency();
    return formatMoney(toCents(value.toFixed(2), minorUnits(currency)), currency);
  };

  constructor() {
    effect(() => {
      const id = this.loanId();
      const period = this.period();
      this.version();
      untracked(() => void this.load(id, period));
    });
  }

  protected optionalDate(value: string | null): string {
    return value ? shortDate(value) : '—';
  }

  private async load(id: string, period: string): Promise<void> {
    this.error.set(null);
    try {
      const data = await this.loans.payoffChart(id, period === 'all_time' ? undefined : period);
      if (id === this.loanId() && period === this.period()) this.data.set(data);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
