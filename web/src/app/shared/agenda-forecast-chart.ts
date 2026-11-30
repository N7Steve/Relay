import { Component, computed, input, signal } from '@angular/core';
import type { ForecastPoint } from '../core/agenda';
import { formatMoney, minorUnits, shortDate } from '../core/format';

const WIDTH = 800;
const HEIGHT = 260;
const PAD = 14;

export interface ForecastPaths {
  band: string;
  normal: string;
  pessimistic: string;
  optimistic: string;
  x: number[];
  y: number[];
}

/** SVG paths for the pessimistic–optimistic band and the three scenario lines. */
export function forecastPaths(points: readonly ForecastPoint[]): ForecastPaths {
  if (!points.length) return { band: '', normal: '', pessimistic: '', optimistic: '', x: [], y: [] };
  const all = points.flatMap((point) => [point.pessimistic.amount, point.optimistic.amount, point.normal.amount]);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const scale = (value: number) => PAD + (1 - (value - min) / span) * (HEIGHT - PAD * 2);
  const x = points.map((_, index) => (points.length === 1 ? WIDTH / 2 : (index / (points.length - 1)) * WIDTH));
  const line = (values: number[]) =>
    values.map((value, index) => `${index ? 'L' : 'M'}${x[index].toFixed(1)},${scale(value).toFixed(1)}`).join(' ');
  const low = points.map((point) => point.pessimistic.amount);
  const high = points.map((point) => point.optimistic.amount);
  const upper = line(high);
  const lower = low
    .map((value, index) => ({ value, index }))
    .reverse()
    .map(({ value, index }) => `L${x[index].toFixed(1)},${scale(value).toFixed(1)}`)
    .join(' ');
  return {
    band: `${upper} ${lower} Z`,
    normal: line(points.map((point) => point.normal.amount)),
    pessimistic: line(low),
    optimistic: line(high),
    x,
    y: points.map((point) => scale(point.normal.amount)),
  };
}

/** Forecast with its uncertainty band and a hover readout of the three scenarios. */
@Component({
  selector: 'relay-forecast-chart',
  template: `
    <div class="fc" (mouseleave)="hover.set(null)">
      <svg [attr.viewBox]="'0 0 ' + width + ' ' + height" preserveAspectRatio="none" role="img" [attr.aria-label]="label()"
        (mousemove)="onMove($event)">
        <path class="fc-band" [attr.d]="paths().band" />
        <path class="fc-line fc-line--edge" [attr.d]="paths().pessimistic" />
        <path class="fc-line fc-line--edge" [attr.d]="paths().optimistic" />
        <path class="fc-line" [attr.d]="paths().normal" />
        @if (hover() !== null) {
          <line class="fc-cursor" [attr.x1]="paths().x[hover()!]" [attr.x2]="paths().x[hover()!]" y1="0" [attr.y2]="height" />
          <circle class="fc-dot" [attr.cx]="paths().x[hover()!]" [attr.cy]="paths().y[hover()!]" r="4" />
        }
      </svg>
      <div class="fc-readout" aria-live="polite">
        @if (active(); as point) {
          <strong>{{ date(point.date) }}</strong>
          <span class="fc-key fc-key--low">Pesimista <b class="privacy-sensitive">{{ money(point.pessimistic.amount) }}</b></span>
          <span class="fc-key fc-key--normal">Normal <b class="privacy-sensitive">{{ money(point.normal.amount) }}</b></span>
          <span class="fc-key fc-key--high">Optimista <b class="privacy-sensitive">{{ money(point.optimistic.amount) }}</b></span>
        }
      </div>
    </div>
  `,
  styles: `
    .fc { display: flex; flex-direction: column; gap: 10px; }
    svg { width: 100%; height: 260px; overflow: visible; }
    .fc-band { fill: color-mix(in srgb, var(--color-blue-500) 14%, transparent); stroke: none; }
    .fc-line { fill: none; stroke: var(--color-blue-500); stroke-width: 2; vector-effect: non-scaling-stroke; }
    .fc-line--edge { stroke-width: 1; stroke-dasharray: 4 4; opacity: 0.6; }
    .fc-cursor { stroke: var(--border-secondary); stroke-width: 1; vector-effect: non-scaling-stroke; }
    .fc-dot { fill: var(--color-blue-500); stroke: var(--color-container); stroke-width: 2; }
    .fc-readout { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: baseline; font-size: 13px; color: var(--text-secondary); min-height: 20px; }
    .fc-readout strong { color: var(--text-primary); font-weight: var(--font-weight-medium); }
    .fc-key b { color: var(--text-primary); font-weight: var(--font-weight-medium); }
    .fc-key::before { content: ''; display: inline-block; width: 10px; height: 2px; margin-right: 6px; vertical-align: middle; background-color: var(--color-blue-500); }
    .fc-key--low::before, .fc-key--high::before { opacity: 0.6; }
  `,
})
export class ForecastChart {
  readonly points = input.required<ForecastPoint[]>();
  readonly currency = input.required<string>();
  readonly label = input('Previsión: escenarios pesimista, normal y optimista');
  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly hover = signal<number | null>(null);
  protected readonly paths = computed(() => forecastPaths(this.points()));
  protected readonly active = computed(() => this.points()[this.hover() ?? this.points().length - 1] ?? null);

  protected onMove(event: MouseEvent): void {
    const svg = event.currentTarget as SVGSVGElement;
    const rect = svg.getBoundingClientRect();
    const count = this.points().length;
    if (!count || !rect.width) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    this.hover.set(Math.round(ratio * (count - 1)));
  }

  protected money(amount: number): string {
    return formatMoney(Math.round(amount * minorUnits(this.currency())), this.currency());
  }

  protected date(value: string): string {
    return shortDate(value);
  }
}
