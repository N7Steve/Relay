import { Component, computed, input, signal } from '@angular/core';
import { formatMoney, minorUnits, shortDate } from '../core/format';

export interface BalancePoint {
  date: string;
  cents: number;
}

const WIDTH = 800;
const HEIGHT = 240;
const PAD = 12;

/**
 * Round axis values covering [min, max] (about `count` steps of 1, 2, 2.5 or 5 × 10ⁿ);
 * exported for tests.
 */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) {
    const pad = Math.abs(min) * 0.05 || 100;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= raw) ?? raw;
  const low = Math.floor(min / step) * step;
  const high = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let value = low; value <= high + step / 2; value += step) ticks.push(Math.round(value));
  return ticks;
}

/** Scales points into the SVG box (to `domain` when given, else to their own range); exported for tests. */
export function chartPath(points: readonly BalancePoint[], domain?: readonly [number, number]): {
  line: string;
  area: string;
  x: number[];
  y: number[];
  baseline: number;
} {
  if (!points.length) return { line: '', area: '', x: [], y: [], baseline: 0 };
  const values = points.map((point) => point.cents);
  const min = domain ? domain[0] : Math.min(...values);
  const max = domain ? domain[1] : Math.max(...values);
  const span = max - min || 1;
  const scale = (value: number) => PAD + (1 - (value - min) / span) * (HEIGHT - PAD * 2);
  const x = points.map((_, index) => (points.length === 1 ? WIDTH / 2 : (index / (points.length - 1)) * WIDTH));
  const y = values.map(scale);
  const line = x.map((px, index) => `${index ? 'L' : 'M'}${px.toFixed(1)},${y[index].toFixed(1)}`).join(' ');
  const area = `${line} L${x.at(-1)!.toFixed(1)},${HEIGHT} L${x[0].toFixed(1)},${HEIGHT} Z`;
  return { line, area, x, y, baseline: scale(values[0]) };
}

/**
 * Drops the flat run before a series' first change, keeping the point just before it, so an
 * all-time chart starts where its accounts started moving instead of at an early opening date.
 * A series that never changes keeps its last month. Exported for tests.
 */
export function trimLeadingFlat(points: readonly BalancePoint[]): BalancePoint[] {
  if (points.length < 2) return [...points];
  const first = points.findIndex((point) => point.cents !== points[0].cents);
  if (first === -1) return points.slice(-31);
  return points.slice(Math.max(0, first - 1));
}

let chartId = 0;

/** Balance line like the classic time-series chart: trend-coloured gradient, dashed start line, hover readout. */
@Component({
  selector: 'relay-balance-chart',
  host: { '[attr.data-tone]': 'tone()' },
  styles: `
    .chart-plot--axis { display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto auto; column-gap: 8px; padding: 0 16px 0 12px; }
    .chart-y { position: relative; min-width: 3.5rem; height: 256px; font-size: 11px; color: var(--text-subdued); font-variant-numeric: tabular-nums; }
    .chart-y span { position: absolute; right: 0; transform: translateY(-50%); white-space: nowrap; }
    .chart-x { grid-column: 2; position: relative; height: 18px; margin-top: 4px; font-size: 11px; color: var(--text-subdued); }
    .chart-x span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
    .chart-x span.chart-x--start { transform: none; }
    .chart-x span.chart-x--end { transform: translateX(-100%); }
    .chart-grid { stroke: var(--divider); stroke-width: 1; }
  `,
  template: `
    @if (points().length > 1) {
      <div class="chart-plot" [class.chart-plot--axis]="axis()">
      @if (axis()) {
        <div class="chart-y" aria-hidden="true">
          @for (tick of ticks(); track tick.value) {
            <span class="privacy-sensitive" [style.top.%]="tick.top">{{ tick.label }}</span>
          }
        </div>
      }
      <div class="chart-frame" (pointermove)="hover($event)" (pointerleave)="active.set(null)">
        <svg class="chart" [attr.viewBox]="'0 0 ' + width + ' ' + height" preserveAspectRatio="none" role="img"
          [attr.aria-label]="label()">
          <defs>
            <linearGradient [attr.id]="gradientId" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stop-color="currentColor" stop-opacity="0.16" />
              <stop offset="1" stop-color="currentColor" stop-opacity="0" />
            </linearGradient>
          </defs>
          @if (axis()) {
            @for (tick of ticks(); track tick.value) {
              <line x1="0" [attr.x2]="width" [attr.y1]="tick.y" [attr.y2]="tick.y" class="chart-grid" vector-effect="non-scaling-stroke" />
            }
          } @else {
            <line x1="0" [attr.x2]="width" [attr.y1]="path().baseline" [attr.y2]="path().baseline" class="chart-baseline" vector-effect="non-scaling-stroke" />
          }
          <path [attr.d]="path().area" [attr.fill]="'url(#' + gradientId + ')'" />
          <path [attr.d]="path().line" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
          @if (active() !== null) {
            <line [attr.x1]="path().x[active()!]" [attr.x2]="path().x[active()!]" y1="0" [attr.y2]="height" class="chart-cursor" vector-effect="non-scaling-stroke" />
          }
        </svg>
        @if (active() !== null) {
          <span class="chart-dot" [style.left.%]="(path().x[active()!] / width) * 100" [style.top.%]="(path().y[active()!] / height) * 100"></span>
          <div class="chart-tooltip" [class.flip]="(path().x[active()!] / width) > 0.7" [style.left.%]="(path().x[active()!] / width) * 100">
            <span class="muted">{{ tooltip().date }}</span>
            <strong class="privacy-sensitive">{{ tooltip().value }}</strong>
          </div>
        }
      </div>
      @if (axis()) {
        <div class="chart-x" aria-hidden="true">
          @for (label of xLabels(); track label.left) {
            <span [style.left.%]="label.left" [class.chart-x--end]="label.left > 90" [class.chart-x--start]="label.left < 10">{{ label.text }}</span>
          }
        </div>
      }
      </div>
    } @else {
      <p class="chart-empty muted">Aún no hay suficiente historial para dibujar la evolución.</p>
    }
  `,
})
export class BalanceChart {
  readonly points = input.required<BalancePoint[]>();
  readonly currency = input.required<string>();
  /** Trend colour: favourable, unfavourable or flat. */
  readonly tone = input<'positive' | 'negative' | 'neutral'>('neutral');
  /** Values that read as gains or losses (a return) carry their sign in the readout. */
  readonly signed = input(false);
  readonly label = input('Evolución del saldo');
  /** Horizontal grid lines with their amounts and dates under the chart. */
  readonly axis = input(true);
  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly gradientId = `balance-fill-${++chartId}`;
  protected readonly active = signal<number | null>(null);
  /** Axis domain: round values around the series (only with `axis`). */
  private readonly domain = computed<[number, number] | undefined>(() => {
    if (!this.axis() || this.points().length < 2) return undefined;
    const values = this.points().map((point) => point.cents);
    const ticks = niceTicks(Math.min(...values), Math.max(...values));
    return [ticks[0], ticks.at(-1)!];
  });
  protected readonly path = computed(() => chartPath(this.points(), this.domain()));
  protected readonly ticks = computed(() => {
    const domain = this.domain();
    if (!domain) return [];
    const values = this.points().map((point) => point.cents);
    const span = domain[1] - domain[0] || 1;
    const units = minorUnits(this.currency());
    const compact = new Intl.NumberFormat('es-ES', { style: 'currency', currency: this.currency(), notation: 'compact', maximumFractionDigits: 1 });
    return niceTicks(Math.min(...values), Math.max(...values)).map((value) => {
      const y = PAD + (1 - (value - domain[0]) / span) * (HEIGHT - PAD * 2);
      return { value, y, top: (y / HEIGHT) * 100, label: compact.format(value / units) };
    });
  });
  /** About five dates spread along the x axis. */
  protected readonly xLabels = computed(() => {
    const points = this.points();
    if (points.length < 2 || !this.axis()) return [];
    const first = points[0].date;
    const last = points.at(-1)!.date;
    const days = (Date.parse(last) - Date.parse(first)) / 86_400_000;
    const format = new Intl.DateTimeFormat('es-ES', days > 300 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });
    const count = Math.min(5, points.length);
    return Array.from({ length: count }, (_, step) => {
      const index = Math.round((step / (count - 1)) * (points.length - 1));
      const [year, month, day] = points[index].date.split('-').map(Number);
      return { left: (index / (points.length - 1)) * 100, text: format.format(new Date(year, month - 1, day)).replace('.', '') };
    });
  });

  protected readonly tooltip = computed(() => {
    const point = this.points()[this.active() ?? this.points().length - 1];
    return point ? { value: formatMoney(point.cents, this.currency(), { sign: this.signed() }), date: shortDate(point.date) } : { value: '', date: '' };
  });

  protected hover(event: PointerEvent): void {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const count = this.points().length;
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    this.active.set(Math.round(ratio * (count - 1)));
  }
}
