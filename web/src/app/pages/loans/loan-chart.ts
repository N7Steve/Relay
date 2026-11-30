import { Component, computed, input, signal } from '@angular/core';
import { isoDate, parseDate, shortDate } from '../../core/format';

export interface ChartPoint {
  date: string;
  value: number;
}

export interface ChartSeries {
  label: string;
  points: ChartPoint[];
  tone: 'primary' | 'accent' | 'warning' | 'muted';
  dashed?: boolean;
  /** Holds each value until the next point (rates, instalments). */
  step?: boolean;
}

const WIDTH = 800;
const HEIGHT = 220;
const PAD = 10;

export interface ChartGeometry {
  paths: string[];
  min: number;
  max: number;
  start: number;
  end: number;
  todayX: number | null;
}

/** SVG paths for every series on one shared time and value scale; exported for tests. */
export function chartGeometry(series: readonly ChartSeries[], today?: string, floorZero = false): ChartGeometry {
  const points = series.flatMap((line) => line.points);
  if (!points.length) return { paths: [], min: 0, max: 0, start: 0, end: 0, todayX: null };
  const times = points.map((point) => parseDate(point.date).getTime());
  const values = points.map((point) => point.value);
  const start = Math.min(...times);
  const end = Math.max(...times);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (floorZero) min = Math.min(0, min);
  const margin = (max - min) * 0.08 || Math.abs(max) * 0.1 || 1;
  max += margin;
  if (!floorZero || min < 0) min -= margin;
  const x = (time: number) => (end === start ? WIDTH / 2 : ((time - start) / (end - start)) * WIDTH);
  const y = (value: number) => PAD + (1 - (value - min) / (max - min)) * (HEIGHT - PAD * 2);
  const paths = series.map((line) => {
    let path = '';
    line.points.forEach((point, index) => {
      const px = x(parseDate(point.date).getTime()).toFixed(1);
      const py = y(point.value).toFixed(1);
      if (index === 0) path += `M${px},${py}`;
      else if (line.step) path += ` H${px} V${py}`;
      else path += ` L${px},${py}`;
    });
    return path;
  });
  const todayTime = today ? parseDate(today).getTime() : null;
  const todayX = todayTime !== null && todayTime > start && todayTime < end ? x(todayTime) : null;
  return { paths, min, max, start, end, todayX };
}

/** The value a series carries on `time`: the last point on or before it (steps) or the nearest one. */
function valueAt(line: ChartSeries, time: number): ChartPoint | null {
  let best: ChartPoint | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const point of line.points) {
    const at = parseDate(point.date).getTime();
    if (line.step) {
      if (at <= time) best = point;
    } else if (Math.abs(at - time) < distance) {
      distance = Math.abs(at - time);
      best = point;
    }
  }
  if (!best || !line.points.length) return null;
  const first = parseDate(line.points[0].date).getTime();
  const last = parseDate(line.points.at(-1)!.date).getTime();
  return time < first - 20 * 86_400_000 || time > last + 40 * 86_400_000 ? null : best;
}

/** Time series for the loan page: several lines on one scale, a "today" marker and a hover readout. */
@Component({
  selector: 'relay-loan-chart',
  template: `
    @if (geometry().paths.length) {
      <div class="lc" (pointermove)="hover($event)" (pointerleave)="cursor.set(null)">
        <div class="lc-plot">
          <span class="lc-axis lc-axis--top">{{ format()(geometry().max) }}</span>
          <span class="lc-axis lc-axis--bottom">{{ format()(geometry().min) }}</span>
          <svg [attr.viewBox]="'0 0 ' + width + ' ' + height" preserveAspectRatio="none" role="img" [attr.aria-label]="label()">
            @if (geometry().todayX !== null) {
              <line class="lc-today" [attr.x1]="geometry().todayX" [attr.x2]="geometry().todayX" y1="0" [attr.y2]="height" />
            }
            @for (line of series(); track line.label; let index = $index) {
              <path [attr.d]="geometry().paths[index]" [attr.data-tone]="line.tone" [class.lc-dashed]="line.dashed" />
            }
            @if (cursor() !== null) {
              <line class="lc-cursor" [attr.x1]="cursor()! * width" [attr.x2]="cursor()! * width" y1="0" [attr.y2]="height" />
            }
          </svg>
        </div>
        <div class="lc-dates">
          <span>{{ edge(geometry().start) }}</span>
          @if (geometry().todayX !== null && labelToday()) {
            <span class="lc-today-label" [style.left.%]="(geometry().todayX! / width) * 100">Hoy</span>
          }
          <span>{{ edge(geometry().end) }}</span>
        </div>
        <div class="lc-readout" aria-live="polite">
          @if (readout(); as data) {
            <strong>{{ data.date }}</strong>
          }
          @for (line of series(); track line.label; let index = $index) {
            <span class="lc-key" [attr.data-tone]="line.tone" [class.lc-key--dashed]="line.dashed">
              {{ line.label }}
              @if (readout()?.values?.[index]; as value) {
                <b class="privacy-sensitive">{{ value }}</b>
              }
            </span>
          }
        </div>
      </div>
    } @else {
      <p class="chart-empty muted">{{ empty() }}</p>
    }
  `,
  styles: `
    .lc { display: flex; flex-direction: column; gap: 6px; touch-action: pan-y; }
    .lc-plot { position: relative; }
    svg { display: block; width: 100%; height: 220px; overflow: visible; }
    path { fill: none; stroke-width: 2; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
    [data-tone='primary'] { --tone: var(--color-blue-500); }
    [data-tone='accent'] { --tone: var(--color-success); }
    [data-tone='warning'] { --tone: var(--color-warning); }
    [data-tone='muted'] { --tone: var(--text-subdued, var(--text-secondary)); }
    path[data-tone] { stroke: var(--tone); }
    .lc-dashed { stroke-dasharray: 6 5; }
    .lc-today, .lc-cursor { stroke: var(--border-secondary); stroke-width: 1; vector-effect: non-scaling-stroke; }
    .lc-today { stroke-dasharray: 2 4; }
    .lc-axis { position: absolute; left: 0; font-size: 11px; color: var(--text-secondary); font-variant-numeric: tabular-nums; pointer-events: none; }
    .lc-axis--top { top: -2px; }
    .lc-axis--bottom { bottom: -2px; }
    .lc-dates { position: relative; display: flex; justify-content: space-between; font-size: 11px; color: var(--text-secondary); }
    .lc-today-label { position: absolute; transform: translateX(-50%); }
    .lc-readout { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: baseline; min-height: 20px; font-size: 13px; color: var(--text-secondary); }
    .lc-readout strong { color: var(--text-primary); font-weight: var(--font-weight-medium); }
    .lc-key b { margin-left: 4px; color: var(--text-primary); font-weight: var(--font-weight-medium); }
    .lc-key::before { content: ''; display: inline-block; width: 12px; height: 0; margin-right: 6px; vertical-align: middle; border-top: 2px solid var(--tone); }
    .lc-key--dashed::before { border-top-style: dashed; }
  `,
})
export class LoanChart {
  readonly series = input.required<ChartSeries[]>();
  readonly format = input.required<(value: number) => string>();
  readonly label = input('Evolución');
  readonly today = input<string | undefined>(undefined);
  readonly floorZero = input(false);
  readonly empty = input('No hay datos suficientes para dibujar el gráfico.');
  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  /** Cursor position as a fraction of the width. */
  protected readonly cursor = signal<number | null>(null);
  protected readonly geometry = computed(() => chartGeometry(this.series(), this.today(), this.floorZero()));

  protected readonly readout = computed(() => {
    const { start, end } = this.geometry();
    const ratio = this.cursor() ?? (this.today() ? null : 1);
    const time = ratio === null ? parseDate(this.today()!).getTime() : start + ratio * (end - start);
    const values = this.series().map((line) => {
      const point = valueAt(line, time);
      return point ? this.format()(point.value) : null;
    });
    return { date: shortDate(isoDate(new Date(time))), values };
  });

  /** Room for "Hoy" between the two year labels. */
  protected readonly labelToday = computed(() => {
    const x = this.geometry().todayX;
    return x !== null && x / WIDTH > 0.08 && x / WIDTH < 0.92;
  });

  protected edge(time: number): string {
    return time ? String(new Date(time).getFullYear()) : '';
  }

  protected hover(event: PointerEvent): void {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (!box.width) return;
    this.cursor.set(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)));
  }
}
