import { Component, computed, input, signal } from '@angular/core';
import { formatMoney, minorUnits, shortDate } from '../core/format';
import { type SankeyLink, type SankeyNode, type TrendPoint, cumulativePaths, sankeyLayout } from '../core/reports';

const SANKEY_W = 800;
const SANKEY_H = 400;
/** Vertical room for a three-line label, and for a compact one-line label. */
const LABEL_H = 38;
const LABEL_H_COMPACT = 18;
const NODE_W = 12;

function money(value: string | number, currency: string): string {
  return formatMoney(Math.round(Number(value) * minorUnits(currency)), currency);
}

/**
 * Label centres as close as possible to `wanted` (any order) while keeping
 * `gap` between neighbours inside [gap/2, height - gap/2]; exported for tests.
 */
export function spreadLabels(wanted: readonly number[], gap: number, height: number): number[] {
  const order = wanted.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const placed = order.map((entry) => entry.value);
  for (let i = 0; i < placed.length; i++) placed[i] = Math.max(placed[i], i ? placed[i - 1] + gap : gap / 2);
  for (let i = placed.length - 1; i >= 0; i--) {
    placed[i] = Math.min(placed[i], i < placed.length - 1 ? placed[i + 1] - gap : height - gap / 2);
  }
  const result = new Array<number>(wanted.length);
  order.forEach((entry, i) => (result[entry.index] = placed[i]));
  return result;
}

/** Cash-flow Sankey: income → cash flow → expenses and surplus (SVG, labels in HTML for crisp text). */
@Component({
  selector: 'relay-report-sankey',
  template: `
    @if (layout().nodes.length) {
      <div class="sankey">
        <svg [attr.viewBox]="'0 0 ' + width + ' ' + height" preserveAspectRatio="none" role="img" aria-label="Flujo de caja">
          @for (link of layout().links; track $index) {
            <path [attr.d]="link.path" [attr.fill]="link.color" class="sankey-link" [class.dim]="hovered() !== null && hovered() !== link.label">
              <title>{{ link.label }}</title>
            </path>
          }
          @for (item of layout().nodes; track item.node.id) {
            <rect [attr.x]="item.x" [attr.y]="item.y" [attr.width]="nodeWidth" [attr.height]="item.height" [attr.fill]="item.color" rx="2" />
          }
        </svg>
        @for (label of labels(); track label.item.node.id) {
          <span class="sankey-label" [class.sankey-label--left]="label.left" [class.sankey-label--compact]="label.compact"
            [style.top.%]="(label.top / height) * 100"
            (pointerenter)="hovered.set(label.item.node.name)" (pointerleave)="hovered.set(null)">
            <strong>{{ name(label.item.node) }}</strong>
            <span class="sankey-figures"><span class="privacy-sensitive">{{ fmt(label.item.node.value) }}</span>
              <span class="muted">· {{ pct(label.item.node.percentage) }}</span></span>
          </span>
        }
      </div>
    } @else {
      <p class="chart-empty muted">Sin movimientos en este mes.</p>
    }
  `,
  styles: `
    .sankey { position: relative; height: 400px; margin: 0 150px; }
    svg { display: block; width: 100%; height: 100%; overflow: visible; }
    .sankey-link { opacity: 0.28; transition: opacity 150ms; }
    .sankey-link:hover { opacity: 0.5; }
    .sankey-link.dim { opacity: 0.1; }
    .sankey-label {
      position: absolute; left: calc(100% + 8px); transform: translateY(-50%);
      display: flex; flex-direction: column; width: 142px; font-size: 12px; line-height: 1.25;
      font-variant-numeric: tabular-nums;
    }
    .sankey-label strong { font-weight: var(--font-weight-semibold); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sankey-figures { white-space: nowrap; color: var(--text-secondary); }
    .sankey-figures .muted { margin-left: 4px; }
    .sankey-label--left { left: auto; right: calc(100% + 8px); text-align: right; }
    .sankey-label--compact { flex-direction: row; align-items: baseline; gap: 6px; width: 142px; white-space: nowrap; }
    .sankey-label--compact strong { flex-shrink: 1; min-width: 0; }
    .sankey-label--compact .muted { display: none; }
    .sankey-label--left.sankey-label--compact { justify-content: flex-end; }
    @media (max-width: 640px) { .sankey { margin: 0 96px; } .sankey-label, .sankey-label--compact { width: 90px; } .sankey-label--compact .privacy-sensitive { display: none; } }
  `,
})
export class ReportSankey {
  readonly nodes = input.required<SankeyNode[]>();
  readonly links = input.required<SankeyLink[]>();
  readonly currency = input.required<string>();
  protected readonly width = SANKEY_W;
  protected readonly height = SANKEY_H;
  protected readonly nodeWidth = NODE_W;
  protected readonly hovered = signal<string | null>(null);
  protected readonly layout = computed(() => sankeyLayout(this.nodes(), this.links(), SANKEY_W, SANKEY_H, NODE_W));
  /** One label per side node, spread out so neighbours never overlap. */
  protected readonly labels = computed(() => {
    const nodes = this.layout().nodes.filter((item) => item.node.kind !== 'cash_flow');
    return [true, false].flatMap((left) => {
      const column = nodes.filter((item) => item.x < SANKEY_W / 2 === left);
      const compact = column.length * LABEL_H > SANKEY_H;
      const centers = spreadLabels(
        column.map((item) => item.y + item.height / 2),
        compact ? LABEL_H_COMPACT : LABEL_H,
        SANKEY_H,
      );
      return column.map((item, index) => ({ item, left, compact, top: centers[index] }));
    });
  });

  protected name(node: SankeyNode): string {
    return node.kind === 'surplus' ? 'Ahorro' : node.kind === 'deficit' ? 'Déficit' : node.name;
  }

  protected fmt(value: string): string {
    return money(value, this.currency());
  }

  protected pct(value: string): string {
    return `${Number(value).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  }
}

const TREND_W = 800;
const TREND_H = 220;

/** Cumulative daily spending of the period against the previous one and, when given, the 12-month average. */
@Component({
  selector: 'relay-report-spending-trend',
  template: `
    <div class="trend-frame" (pointermove)="hover($event)" (pointerleave)="active.set(null)">
      <svg [attr.viewBox]="'0 0 ' + width + ' ' + height" preserveAspectRatio="none" role="img" aria-label="Gasto acumulado">
        <path [attr.d]="paths().previous" class="trend-previous" fill="none" vector-effect="non-scaling-stroke" />
        @if (paths().average) {
          <path [attr.d]="paths().average" class="trend-average" fill="none" vector-effect="non-scaling-stroke" />
        }
        <path [attr.d]="paths().current" class="trend-current" fill="none" vector-effect="non-scaling-stroke" />
        @if (active() !== null) {
          <line [attr.x1]="cursorX()" [attr.x2]="cursorX()" y1="0" [attr.y2]="height" class="chart-cursor" vector-effect="non-scaling-stroke" />
        }
      </svg>
      @if (readout(); as info) {
        <div class="chart-tooltip" [class.flip]="cursorX() / width > 0.7" [style.left.%]="(cursorX() / width) * 100">
          <span class="muted">Día {{ info.day }}{{ info.date ? ' · ' + info.date : '' }}</span>
          <strong class="privacy-sensitive">{{ info.current }}</strong>
          <span class="muted privacy-sensitive">Anterior: {{ info.previous }}</span>
          @if (info.average) {<span class="muted privacy-sensitive">{{ averageLabel() }}: {{ info.average }}</span>}
        </div>
      }
    </div>
  `,
  styles: `
    .trend-frame { position: relative; height: 220px; }
    svg { display: block; width: 100%; height: 100%; }
    .trend-current { stroke: var(--amount-out); stroke-width: 2.5; stroke-linejoin: round; }
    .trend-previous { stroke: var(--text-subdued); stroke-width: 1.5; stroke-dasharray: 5 4; }
    .trend-average { stroke: var(--color-blue-500); stroke-width: 2; stroke-dasharray: 1 5; stroke-linecap: round; stroke-linejoin: round; }
  `,
})
export class ReportSpendingTrend {
  readonly current = input.required<TrendPoint[]>();
  readonly previous = input.required<TrendPoint[]>();
  readonly currency = input.required<string>();
  /** Average cumulative spending of the last 12 months on the same days (optional third line). */
  readonly average = input<TrendPoint[] | null | undefined>(null);
  /** Its name in the tooltip, as in the legend. */
  readonly averageLabel = input('Media 12 meses');
  protected readonly width = TREND_W;
  protected readonly height = TREND_H;
  protected readonly active = signal<number | null>(null);
  protected readonly paths = computed(() => cumulativePaths(this.current(), this.previous(), TREND_W, TREND_H, 8, this.average() ?? []));
  protected readonly cursorX = computed(() => ((this.active() ?? 0) / (this.paths().days - 1)) * TREND_W);
  protected readonly readout = computed(() => {
    const index = this.active();
    if (index === null) return null;
    const pick = (points: TrendPoint[]) => points[Math.min(index, points.length - 1)];
    const current = index < this.current().length ? this.current()[index] : undefined;
    const previous = pick(this.previous());
    const average = this.average()?.length ? pick(this.average()!) : undefined;
    return {
      day: index + 1,
      date: current ? shortDate(current.date) : '',
      current: current ? money(current.amount, this.currency()) : '—',
      previous: previous ? money(previous.amount, this.currency()) : '—',
      average: average ? money(average.amount, this.currency()) : '',
    };
  });

  protected hover(event: PointerEvent): void {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    this.active.set(Math.round(ratio * (this.paths().days - 1)));
  }
}
