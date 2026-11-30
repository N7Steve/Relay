import { Component, computed, input, signal } from '@angular/core';
import { formatMoney, shortDate } from '../core/format';

export interface BalancePoint {
  date: string;
  cents: number;
}

const WIDTH = 600;
const HEIGHT = 180;
const PAD = 6;

/** Scales points into the SVG box; exported for tests. */
export function chartPath(points: readonly BalancePoint[]): { line: string; area: string; x: number[]; y: number[] } {
  if (!points.length) return { line: '', area: '', x: [], y: [] };
  const values = points.map((point) => point.cents);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = points.map((_, index) => (points.length === 1 ? WIDTH / 2 : (index / (points.length - 1)) * WIDTH));
  const y = values.map((value) => PAD + (1 - (value - min) / span) * (HEIGHT - PAD * 2));
  const line = x.map((px, index) => `${index ? 'L' : 'M'}${px.toFixed(1)},${y[index].toFixed(1)}`).join(' ');
  const area = `${line} L${x.at(-1)!.toFixed(1)},${HEIGHT} L${x[0].toFixed(1)},${HEIGHT} Z`;
  return { line, area, x, y };
}

/** Balance over time as a line with a hover readout. */
@Component({
  selector: 'relay-balance-chart',
  template: `
    <div class="chart-readout">
      <strong>{{ readout().value }}</strong>
      <span class="muted">{{ readout().date }}</span>
      @if (change(); as delta) {
        <span class="chart-change" [class.amount--income]="delta.cents > 0" [class.amount--debt]="delta.cents < 0">
          {{ delta.label }}
        </span>
      }
    </div>
    @if (points().length > 1) {
      <svg
        class="chart"
        [attr.viewBox]="'0 0 ' + width + ' ' + height"
        preserveAspectRatio="none"
        role="img"
        [attr.aria-label]="'Evolución del saldo: ' + readout().value"
        (pointermove)="hover($event)"
        (pointerleave)="active.set(null)"
      >
        <defs>
          <linearGradient id="balance-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stop-color="currentColor" stop-opacity="0.18" />
            <stop offset="1" stop-color="currentColor" stop-opacity="0" />
          </linearGradient>
        </defs>
        <path [attr.d]="path().area" fill="url(#balance-fill)" />
        <path [attr.d]="path().line" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" />
        @if (active() !== null) {
          <line
            [attr.x1]="path().x[active()!]"
            [attr.x2]="path().x[active()!]"
            y1="0"
            [attr.y2]="height"
            class="chart-cursor"
            vector-effect="non-scaling-stroke"
          />
        }
      </svg>
    } @else {
      <p class="chart-empty muted">Aún no hay suficiente historial para dibujar la evolución.</p>
    }
  `,
})
export class BalanceChart {
  readonly points = input.required<BalancePoint[]>();
  readonly currency = input.required<string>();
  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly active = signal<number | null>(null);
  protected readonly path = computed(() => chartPath(this.points()));

  protected readonly readout = computed(() => {
    const points = this.points();
    const point = points[this.active() ?? points.length - 1];
    if (!point) return { value: '—', date: '' };
    return { value: formatMoney(point.cents, this.currency()), date: shortDate(point.date) };
  });

  /** Change from the first point of the range to the shown one. */
  protected readonly change = computed(() => {
    const points = this.points();
    if (points.length < 2) return null;
    const point = points[this.active() ?? points.length - 1];
    const cents = point.cents - points[0].cents;
    const base = Math.abs(points[0].cents);
    const percent = base ? ` (${((cents / base) * 100).toLocaleString('es-ES', { maximumFractionDigits: 1, signDisplay: 'exceptZero' })} %)` : '';
    return { cents, label: formatMoney(cents, this.currency(), { sign: true }) + percent };
  });

  protected hover(event: PointerEvent): void {
    const box = (event.currentTarget as SVGElement).getBoundingClientRect();
    const count = this.points().length;
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    this.active.set(Math.round(ratio * (count - 1)));
  }
}
