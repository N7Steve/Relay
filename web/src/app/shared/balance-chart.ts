import { Component, computed, input, signal } from '@angular/core';
import { formatMoney, shortDate } from '../core/format';

export interface BalancePoint {
  date: string;
  cents: number;
}

const WIDTH = 800;
const HEIGHT = 240;
const PAD = 12;

/** Scales points into the SVG box; exported for tests. */
export function chartPath(points: readonly BalancePoint[]): {
  line: string;
  area: string;
  x: number[];
  y: number[];
  baseline: number;
} {
  if (!points.length) return { line: '', area: '', x: [], y: [], baseline: 0 };
  const values = points.map((point) => point.cents);
  const min = Math.min(...values);
  const max = Math.max(...values);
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
  template: `
    @if (points().length > 1) {
      <div class="chart-frame" (pointermove)="hover($event)" (pointerleave)="active.set(null)">
        <svg class="chart" [attr.viewBox]="'0 0 ' + width + ' ' + height" preserveAspectRatio="none" role="img"
          [attr.aria-label]="label()">
          <defs>
            <linearGradient [attr.id]="gradientId" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stop-color="currentColor" stop-opacity="0.16" />
              <stop offset="1" stop-color="currentColor" stop-opacity="0" />
            </linearGradient>
          </defs>
          <line x1="0" [attr.x2]="width" [attr.y1]="path().baseline" [attr.y2]="path().baseline" class="chart-baseline" vector-effect="non-scaling-stroke" />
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
  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly gradientId = `balance-fill-${++chartId}`;
  protected readonly active = signal<number | null>(null);
  protected readonly path = computed(() => chartPath(this.points()));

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
