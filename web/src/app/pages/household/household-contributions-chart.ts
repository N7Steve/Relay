import { Component, computed, input, signal } from '@angular/core';
import { formatMoney, isoDate, minorUnits } from '../../core/format';
import { type ContributionMonth, contributionChart, memberColor } from '../../core/household';
import { toCents } from '../../core/planning';

const compactMoney = new Map<string, Intl.NumberFormat>();

/** Each member's common fund contributions month by month: grouped bars, one colour per member. */
@Component({
  selector: 'relay-household-contributions-chart',
  styles: `
    :host { display: flex; flex-direction: column; gap: 12px; }
    .legend { flex-wrap: wrap; }
    .legend-item::before { background-color: var(--swatch); }
    .frame { --gutter: 56px; position: relative; padding-left: var(--gutter); }
    .area { position: relative; height: 180px; }
    .tick { position: absolute; left: 0; right: 0; border-top: 1px solid var(--border-secondary); }
    .tick:not(:first-child) { border-top-style: dashed; }
    .tick span { position: absolute; right: calc(100% + 8px); transform: translateY(-50%); font-size: 11px; color: var(--text-secondary);
      white-space: nowrap; font-variant-numeric: tabular-nums; }
    .columns, .labels { display: grid; gap: 4px; }
    .columns { position: absolute; inset: 0; }
    .column { display: flex; align-items: flex-end; justify-content: center; gap: 2px; height: 100%; padding: 0 2px; border-radius: 6px;
      outline: none; cursor: default; }
    .column:hover, .column:focus-visible, .column.active { background-color: var(--color-surface-hover); }
    .column.selected { background-color: var(--color-surface-inset); }
    .bar { flex: 0 1 14px; min-width: 3px; border-radius: 4px 4px 0 0; background-color: var(--bar); }
    .labels { margin-top: 6px; }
    .labels span { overflow: hidden; font-size: 11px; text-align: center; white-space: nowrap; color: var(--text-secondary); }
    .labels span.selected { font-weight: var(--font-weight-semibold); color: var(--text-primary); }
    .chart-tooltip { top: 4px; gap: 2px; z-index: 1; }
    .tooltip-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
    .tooltip-row span { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary); }
    .tooltip-row span::before { content: ''; width: 8px; height: 8px; border-radius: 2px; background-color: var(--swatch); }
    .tooltip-total { margin-top: 2px; padding-top: 4px; border-top: 1px solid var(--border-secondary); }
    .tooltip-title::first-letter { text-transform: uppercase; }
    @media (max-width: 560px) { .frame { --gutter: 44px; } .labels span { font-size: 10px; } }
  `,
  template: `
    <div class="legend" aria-hidden="true">
      @for (member of members(); track member.user_id; let index = $index) {
        <span class="legend-item" [style.--swatch]="color(index)">{{ member.name }}</span>
      }
    </div>
    <div class="frame" (pointerleave)="active.set(null)">
      <div class="area">
        @for (tick of chart().ticks; track tick.value) {
          <span class="tick" [style.bottom.%]="tick.percent" aria-hidden="true"><span class="privacy-sensitive">{{ axis(tick.value) }}</span></span>
        }
        <div class="columns" role="list" aria-label="Aportaciones al fondo común por mes" [style.grid-template-columns]="grid()">
          @for (column of chart().columns; track column.month; let index = $index) {
            <div class="column" role="listitem" tabindex="0" [class.active]="active() === index" [class.selected]="column.month === selected()"
              [attr.aria-label]="describe(column)" (pointerenter)="active.set(index)" (focus)="active.set(index)" (blur)="active.set(null)">
              @for (bar of column.bars; track bar.user_id) {
                <span class="bar privacy-sensitive" [style.height.%]="bar.percent" [style.--bar]="bar.color"></span>
              }
            </div>
          }
        </div>
      </div>
      <div class="labels" aria-hidden="true" [style.grid-template-columns]="grid()">
        @for (column of chart().columns; track column.month) {
          <span [class.selected]="column.month === selected()">{{ column.label }}</span>
        }
      </div>
      @if (readout(); as info) {
        <div class="chart-tooltip" [class.flip]="info.flip" [style.left]="info.left" role="presentation">
          <strong class="tooltip-title">{{ info.column.title }}</strong>
          @for (bar of info.column.bars; track bar.user_id) {
            <span class="tooltip-row"><span [style.--swatch]="bar.color">{{ bar.name }}</span><b class="privacy-sensitive">{{ money(bar.amount) }}</b></span>
          }
          <span class="tooltip-row tooltip-total"><span>Total</span><b class="privacy-sensitive">{{ money(info.column.total) }}</b></span>
        </div>
      }
    </div>
  `,
})
export class HouseholdContributionsChart {
  readonly months = input.required<ContributionMonth[]>();
  readonly members = input.required<{ user_id: string; name: string }[]>();
  readonly currency = input.required<string>();
  /** The month shown on the page, highlighted when it is in the chart. */
  readonly month = input<Date | null>(null);
  protected readonly active = signal<number | null>(null);
  protected readonly color = memberColor;

  protected readonly chart = computed(() => contributionChart(this.months(), this.members()));
  protected readonly grid = computed(() => `repeat(${Math.max(1, this.chart().columns.length)}, minmax(0, 1fr))`);
  protected readonly selected = computed(() => {
    const month = this.month();
    return month ? isoDate(new Date(month.getFullYear(), month.getMonth(), 1)) : null;
  });
  protected readonly readout = computed(() => {
    const index = this.active();
    const columns = this.chart().columns;
    if (index === null || !columns[index]) return null;
    const center = (index + 0.5) / columns.length;
    // The frame keeps an axis gutter on the left; the columns share the rest.
    return { column: columns[index], flip: center > 0.6, left: `calc(var(--gutter) + (100% - var(--gutter)) * ${center})` };
  });

  protected money(amount: number): string {
    const currency = this.currency();
    return formatMoney(toCents(String(amount), minorUnits(currency)), currency);
  }

  /** Axis labels without decimals ("1500 €", "15 mil €"). */
  protected axis(value: number): string {
    const currency = this.currency();
    let format = compactMoney.get(currency);
    if (!format) {
      format = new Intl.NumberFormat('es-ES', { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 });
      compactMoney.set(currency, format);
    }
    return format.format(value);
  }

  protected describe(column: { title: string; total: number; bars: { name: string; amount: number }[] }): string {
    const parts = column.bars.map((bar) => `${bar.name}: ${this.money(bar.amount)}`);
    return `${column.title}. ${parts.join(', ')}. Total: ${this.money(column.total)}`;
  }
}
