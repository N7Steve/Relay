import { Component, computed, input, signal } from '@angular/core';
import { formatMoney, minorUnits, shortDate } from '../../core/format';
import { niceTicks } from '../../shared/balance-chart';
import type { EvolutionPoint, MonthFlow } from './model';

const WIDTH = 800;
const HEIGHT = 240;
const PAD = 12;

const compactMoney = (cents: number, currency: string) =>
  new Intl.NumberFormat('es-ES', { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }).format(cents / minorUnits(currency));

/** Five dates spread under a series. */
function dateLabels(dates: readonly string[]): { left: number; text: string }[] {
  if (dates.length < 2) return [];
  const days = (Date.parse(dates.at(-1)!) - Date.parse(dates[0])) / 86_400_000;
  const format = new Intl.DateTimeFormat('es-ES', days > 300 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });
  const count = Math.min(5, dates.length);
  return Array.from({ length: count }, (_, step) => {
    const index = Math.round((step / (count - 1)) * (dates.length - 1));
    const [year, month, day] = dates[index].split('-').map(Number);
    return { left: (index / (dates.length - 1)) * 100, text: format.format(new Date(year, month - 1, day)).replace('.', '') };
  });
}

const AXIS_STYLES = `
  .plot { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 8px; padding: 0 16px 0 12px; }
  .axis-y { position: relative; min-width: 3.5rem; font-size: 11px; color: var(--text-subdued); font-variant-numeric: tabular-nums; }
  .axis-y span { position: absolute; right: 0; transform: translateY(-50%); white-space: nowrap; }
  .axis-x { grid-column: 2; position: relative; height: 18px; margin-top: 4px; font-size: 11px; color: var(--text-subdued); }
  .axis-x span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
  .axis-x span.start { transform: none; }
  .axis-x span.end { transform: translateX(-100%); }
  .grid { stroke: var(--divider); stroke-width: 1; }
  .frame { position: relative; cursor: crosshair; }
  svg { display: block; width: 100%; height: 100%; touch-action: pan-y; }
  .tip-row { display: flex; justify-content: space-between; gap: 16px; }
  .swatch { display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 999px; background: var(--swatch); }
`;

/**
 * Joint value of the portfolios against the capital put in: the gap between both lines is the
 * profit (or loss) the market has added.
 */
@Component({
  selector: 'relay-portfolio-evolution',
  styles: `
    ${AXIS_STYLES}
    :host { display: block; padding-bottom: 16px; }
    .axis-y, .frame { height: 256px; }
    .value { stroke: var(--color-violet-500); stroke-width: 2.5; stroke-linejoin: round; }
    .fill-start { stop-color: var(--color-violet-500); }
    .invested { stroke: var(--text-subdued); stroke-width: 1.5; stroke-dasharray: 6 5; }
    .cursor { stroke: var(--text-subdued); stroke-width: 1; }
    .dot { position: absolute; width: 10px; height: 10px; margin: -5px 0 0 -5px; border: 2px solid var(--color-container);
      border-radius: 999px; background-color: var(--color-violet-500); pointer-events: none; }
  `,
  template: `
    @if (points().length > 1) {
      <div class="plot">
        <div class="axis-y" aria-hidden="true">
          @for (tick of ticks(); track tick.value) {
            <span class="privacy-sensitive" [style.top.%]="tick.top">{{ tick.label }}</span>
          }
        </div>
        <div class="frame" (pointermove)="hover($event)" (pointerleave)="active.set(null)">
          <svg [attr.viewBox]="'0 0 ' + width + ' ' + height" preserveAspectRatio="none" role="img"
            aria-label="Valor de las carteras frente al capital aportado">
            <defs>
              <linearGradient [attr.id]="gradientId" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" class="fill-start" stop-opacity="0.22" />
                <stop offset="1" class="fill-start" stop-opacity="0" />
              </linearGradient>
            </defs>
            @for (tick of ticks(); track tick.value) {
              <line x1="0" [attr.x2]="width" [attr.y1]="tick.y" [attr.y2]="tick.y" class="grid" vector-effect="non-scaling-stroke" />
            }
            <path [attr.d]="paths().area" [attr.fill]="'url(#' + gradientId + ')'" />
            <path [attr.d]="paths().invested" class="invested" fill="none" vector-effect="non-scaling-stroke" />
            <path [attr.d]="paths().value" class="value" fill="none" vector-effect="non-scaling-stroke" />
            @if (active() !== null) {
              <line [attr.x1]="paths().x[active()!]" [attr.x2]="paths().x[active()!]" y1="0" [attr.y2]="height" class="cursor"
                vector-effect="non-scaling-stroke" />
            }
          </svg>
          @if (readout(); as info) {
            <span class="dot" [style.left.%]="info.left" [style.top.%]="info.top"></span>
            <div class="chart-tooltip" [class.flip]="info.left > 70" [style.left.%]="info.left">
              <span class="muted">{{ info.date }}</span>
              <span class="tip-row"><span><span class="swatch" style="--swatch: var(--color-violet-500)"></span>Valor</span>
                <strong class="privacy-sensitive">{{ info.value }}</strong></span>
              <span class="tip-row"><span><span class="swatch" style="--swatch: var(--text-subdued)"></span>Aportado</span>
                <span class="privacy-sensitive">{{ info.invested }}</span></span>
              <span class="tip-row"><span>Ganancia</span><span class="privacy-sensitive" [class.figure--positive]="info.gain >= 0"
                [class.figure--debt]="info.gain < 0">{{ info.gainLabel }}</span></span>
            </div>
          }
        </div>
        <div class="axis-x" aria-hidden="true">
          @for (label of xLabels(); track label.left) {
            <span [style.left.%]="label.left" [class.end]="label.left > 90" [class.start]="label.left < 10">{{ label.text }}</span>
          }
        </div>
      </div>
    } @else {
      <p class="chart-empty muted">Aún no hay suficiente historial para dibujar la evolución.</p>
    }
  `,
})
export class PortfolioEvolutionChart {
  readonly points = input.required<EvolutionPoint[]>();
  readonly currency = input.required<string>();
  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly gradientId = `portfolio-fill-${Math.random().toString(36).slice(2)}`;
  protected readonly active = signal<number | null>(null);

  private readonly domain = computed<[number, number]>(() => {
    const values = this.points().flatMap((point) => [point.value, point.invested]);
    const ticks = niceTicks(Math.min(...values), Math.max(...values));
    return [ticks[0], ticks.at(-1)!];
  });

  private scale(value: number): number {
    const [min, max] = this.domain();
    return PAD + (1 - (value - min) / (max - min || 1)) * (HEIGHT - PAD * 2);
  }

  protected readonly paths = computed(() => {
    const points = this.points();
    const x = points.map((_, index) => (index / Math.max(1, points.length - 1)) * WIDTH);
    const line = (values: number[]) => values.map((value, index) => `${index ? 'L' : 'M'}${x[index].toFixed(1)},${this.scale(value).toFixed(1)}`).join(' ');
    const value = line(points.map((point) => point.value));
    return {
      x,
      value,
      invested: line(points.map((point) => point.invested)),
      area: points.length ? `${value} L${WIDTH},${HEIGHT} L0,${HEIGHT} Z` : '',
    };
  });

  protected readonly ticks = computed(() => {
    const values = this.points().flatMap((point) => [point.value, point.invested]);
    if (!values.length) return [];
    return niceTicks(Math.min(...values), Math.max(...values)).map((value) => {
      const y = this.scale(value);
      return { value, y, top: (y / HEIGHT) * 100, label: compactMoney(value, this.currency()) };
    });
  });

  protected readonly xLabels = computed(() => dateLabels(this.points().map((point) => point.date)));

  protected readonly readout = computed(() => {
    const index = this.active();
    const point = index === null ? undefined : this.points()[index];
    if (index === null || !point) return null;
    const currency = this.currency();
    const gain = point.value - point.invested;
    return {
      left: (this.paths().x[index] / WIDTH) * 100,
      top: (this.scale(point.value) / HEIGHT) * 100,
      date: shortDate(point.date),
      value: formatMoney(point.value, currency),
      invested: formatMoney(point.invested, currency),
      gain,
      gainLabel: formatMoney(gain, currency, { sign: true }),
    };
  });

  protected hover(event: PointerEvent): void {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    this.active.set(Math.round(ratio * (this.points().length - 1)));
  }
}

/** Money put in (up) or taken out (down) of the portfolios each month. */
@Component({
  selector: 'relay-portfolio-flows',
  styles: `
    :host { display: block; }
    .bars { position: relative; display: flex; align-items: stretch; gap: 6px; height: 168px; padding: 0 4px; }
    .zero { position: absolute; left: 0; right: 0; border-top: 1px solid var(--divider); }
    .bar { position: relative; flex: 1; min-width: 0; border: 0; padding: 0; background: none; cursor: default; }
    .bar span { position: absolute; left: 12%; right: 12%; border-radius: 6px 6px 2px 2px; background-color: var(--color-violet-500);
      opacity: 0.85; transition: opacity var(--motion-fast, 120ms); }
    .bar.out span { border-radius: 2px 2px 6px 6px; background-color: var(--amount-out); }
    .bar:hover span, .bar.active span { opacity: 1; }
    .bars:hover .bar:not(:hover) span { opacity: 0.45; }
    .months { display: flex; gap: 6px; padding: 6px 4px 0; font-size: 11px; color: var(--text-subdued); }
    .months span { flex: 1; min-width: 0; text-align: center; overflow: hidden; white-space: nowrap; }
    .readout { display: flex; justify-content: space-between; gap: 12px; min-height: 20px; margin-top: 10px; font-size: 13px; }
  `,
  template: `
    @if (flows().length) {
      <div class="bars" (pointerleave)="active.set(null)" role="img" [attr.aria-label]="'Aportaciones netas de los últimos ' + flows().length + ' meses'">
        <span class="zero" [style.top.%]="zero()"></span>
        @for (bar of bars(); track bar.month; let index = $index) {
          <button type="button" class="bar" [class.out]="bar.net < 0" [class.active]="active() === index"
            (pointerenter)="active.set(index)" (focus)="active.set(index)" [attr.aria-label]="bar.label + ': ' + bar.amount">
            <span [style.top.%]="bar.top" [style.height.%]="bar.height"></span>
          </button>
        }
      </div>
      <div class="months" aria-hidden="true">
        @for (bar of bars(); track bar.month; let index = $index) {
          <span>{{ showLabel(index) ? bar.short : '' }}</span>
        }
      </div>
      <p class="readout">
        @if (active() !== null) {
          <span class="muted">{{ bars()[active()!].label }}</span>
          <strong class="privacy-sensitive" [class.figure--debt]="bars()[active()!].net < 0">{{ bars()[active()!].amount }}</strong>
        } @else {
          <span class="muted">Media mensual</span>
          <strong class="privacy-sensitive">{{ average() }}</strong>
        }
      </p>
    } @else {
      <p class="chart-empty muted">Sin aportaciones en este periodo.</p>
    }
  `,
})
export class PortfolioFlowsChart {
  readonly flows = input.required<MonthFlow[]>();
  readonly currency = input.required<string>();
  protected readonly active = signal<number | null>(null);

  private readonly range = computed(() => {
    const values = this.flows().map((flow) => flow.net);
    return { max: Math.max(0, ...values), min: Math.min(0, ...values) };
  });

  /** Where zero sits, from the top (%). */
  protected readonly zero = computed(() => {
    const { max, min } = this.range();
    return max - min ? (max / (max - min)) * 100 : 100;
  });

  protected readonly bars = computed(() => {
    const { max, min } = this.range();
    const span = max - min || 1;
    const long = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
    const short = new Intl.DateTimeFormat('es-ES', { month: 'short' });
    return this.flows().map((flow) => {
      const [year, month] = flow.month.split('-').map(Number);
      const date = new Date(year, month - 1, 1);
      const height = (Math.abs(flow.net) / span) * 100;
      return {
        ...flow,
        top: flow.net >= 0 ? this.zero() - height : this.zero(),
        height: Math.max(flow.net ? 1.5 : 0, height),
        label: long.format(date),
        short: short.format(date).replace('.', ''),
        amount: formatMoney(flow.net, this.currency(), { sign: true }),
      };
    });
  });

  protected readonly average = computed(() => {
    const flows = this.flows();
    const total = flows.reduce((sum, flow) => sum + flow.net, 0);
    return formatMoney(Math.round(total / Math.max(1, flows.length)), this.currency());
  });

  /** Every month's name when they fit, otherwise every other one, then every third. */
  protected showLabel(index: number): boolean {
    const count = this.flows().length;
    const every = count > 18 ? 3 : count > 12 ? 2 : 1;
    return (count - 1 - index) % every === 0;
  }
}

export interface AllocationSlice {
  id: string;
  label: string;
  detail?: string | null;
  cents: number;
  color: string;
}

/** Share of each portfolio in the joint value, as a ring with its legend. */
@Component({
  selector: 'relay-portfolio-allocation',
  styles: `
    :host { display: grid; grid-template-columns: 148px minmax(0, 1fr); align-items: center; gap: 20px; }
    @media (max-width: 480px) { :host { grid-template-columns: 1fr; justify-items: center; } }
    .ring { position: relative; width: 148px; height: 148px; }
    .ring svg { width: 100%; height: 100%; transform: rotate(-90deg); }
    .ring circle { fill: none; stroke-width: 16; transition: opacity var(--motion-fast, 120ms); }
    .ring .track { stroke: var(--color-surface-inset); }
    .ring.hovering circle.slice:not(.active) { opacity: 0.35; }
    .center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
      text-align: center; font-size: 12px; color: var(--text-secondary); }
    .center strong { font-size: 18px; font-weight: var(--font-weight-medium); color: var(--text-primary); font-variant-numeric: tabular-nums; }
    ul { display: flex; flex-direction: column; gap: 10px; width: 100%; margin: 0; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; font-size: 14px; }
    .swatch { width: 10px; height: 10px; border-radius: 3px; background: var(--swatch); }
    .name { display: flex; flex-direction: column; min-width: 0; }
    .name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .name small { font-size: 12px; color: var(--text-subdued); }
    .share { display: flex; flex-direction: column; align-items: flex-end; font-variant-numeric: tabular-nums; }
    .share small { font-size: 12px; color: var(--text-subdued); }
  `,
  template: `
    <div class="ring" [class.hovering]="active() !== null">
      <svg viewBox="0 0 120 120" role="img" aria-label="Distribución por cartera">
        <circle class="track" cx="60" cy="60" [attr.r]="radius" />
        @for (slice of arcs(); track slice.id) {
          <circle class="slice" [class.active]="active() === slice.id" cx="60" cy="60" [attr.r]="radius" [style.stroke]="slice.color"
            [attr.stroke-dasharray]="slice.dash" [attr.stroke-dashoffset]="slice.offset" />
        }
      </svg>
      <div class="center">
        @if (focused(); as slice) {
          <strong>{{ slice.percent }}</strong>
          <span>{{ slice.label }}</span>
        } @else {
          <strong>{{ arcs().length }}</strong>
          <span>{{ arcs().length === 1 ? 'cartera' : 'carteras' }}</span>
        }
      </div>
    </div>
    <ul>
      @for (slice of arcs(); track slice.id) {
        <li (pointerenter)="active.set(slice.id)" (pointerleave)="active.set(null)">
          <span class="swatch" [style.--swatch]="slice.color"></span>
          <span class="name"><span>{{ slice.label }}</span>@if (slice.detail) {<small>{{ slice.detail }}</small>}</span>
          <span class="share"><strong>{{ slice.percent }}</strong><small class="privacy-sensitive">{{ slice.amount }}</small></span>
        </li>
      }
    </ul>
  `,
})
export class PortfolioAllocation {
  readonly slices = input.required<AllocationSlice[]>();
  readonly currency = input.required<string>();
  protected readonly radius = 50;
  protected readonly active = signal<string | null>(null);

  protected readonly arcs = computed(() => {
    const slices = this.slices().filter((slice) => slice.cents > 0);
    const total = slices.reduce((sum, slice) => sum + slice.cents, 0) || 1;
    const circumference = 2 * Math.PI * this.radius;
    const gap = slices.length > 1 ? 2 : 0;
    let start = 0;
    return slices.map((slice) => {
      const length = (slice.cents / total) * circumference;
      const arc = {
        ...slice,
        dash: `${Math.max(0, length - gap)} ${circumference}`,
        offset: -start,
        percent: new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 1 }).format(slice.cents / total),
        amount: formatMoney(slice.cents, this.currency()),
      };
      start += length;
      return arc;
    });
  });

  protected readonly focused = computed(() => this.arcs().find((slice) => slice.id === this.active()) ?? null);
}
