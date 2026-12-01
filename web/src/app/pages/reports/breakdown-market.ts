import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatMoney, minorUnits } from '../../core/format';
import { Icon } from '../../shared/icon';
import type { TransactionsBreakdown } from './breakdown-api';

type Valuation = TransactionsBreakdown['valuations'][number];

export interface MarketBar {
  account_id: string;
  name: string;
  value: number;
  currency: string;
  /** Bar start and width in % of the track; the zero axis is at `axis`. */
  left: number;
  width: number;
}

/**
 * Diverging bars for market movements: gains grow right from the zero axis,
 * losses left. The axis sits where the largest loss and the largest gain fit
 * on one scale, so an all-gains period uses the whole width. Largest gain
 * first, largest loss last.
 */
export function marketBars(rows: readonly Valuation[]): { axis: number; bars: MarketBar[]; gains: number; losses: number } {
  const values = rows.map((row) => ({ account_id: row.account_id, name: row.name, value: Number(row.amount.amount) || 0, currency: row.amount.currency }));
  const maxGain = Math.max(0, ...values.map((row) => row.value));
  const maxLoss = Math.max(0, ...values.map((row) => -row.value));
  const span = maxGain + maxLoss;
  const axis = span > 0 ? (maxLoss / span) * 100 : 50;
  const bars = values
    .sort((a, b) => b.value - a.value)
    .map((row) => {
      const width = span > 0 ? (Math.abs(row.value) / span) * 100 : 0;
      return { ...row, width, left: row.value < 0 ? axis - width : axis };
    });
  return {
    axis,
    bars,
    gains: values.reduce((sum, row) => sum + Math.max(0, row.value), 0),
    losses: values.reduce((sum, row) => sum + Math.min(0, row.value), 0),
  };
}

/**
 * "Movimientos de mercado" of the transactions breakdown: how much each
 * managed portfolio gained or lost in value in the period, as diverging bars.
 */
@Component({
  selector: 'relay-breakdown-market',
  imports: [Icon, RouterLink],
  styles: `
    :host { display: flex; flex-direction: column; gap: 12px; }
    .head { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: var(--font-weight-medium); }
    .head relay-icon, .head strong { color: var(--t); }
    .head strong { font-weight: var(--font-weight-semibold); }
    .desc { margin: -8px 0 0; font-size: 12.5px; color: var(--text-subdued); }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12.5px; color: var(--text-secondary);
      background-color: color-mix(in oklab, var(--c) 9%, transparent); }
    .chip relay-icon, .chip strong { color: var(--c); }
    .chip strong { font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .market { display: flex; flex-direction: column; padding: 6px 12px; border-radius: 12px; box-shadow: var(--shadow-border-xs); }
    .bar-row { display: grid; grid-template-columns: minmax(6rem, 12rem) minmax(4rem, 1fr) minmax(6.5rem, auto); align-items: center; gap: 12px; padding: 7px 0; }
    .bar-row + .bar-row { border-top: 1px solid var(--border-secondary); }
    .acc { overflow: hidden; color: var(--text-primary); font-weight: var(--font-weight-medium); text-decoration: none; text-overflow: ellipsis; white-space: nowrap; }
    .acc:hover { text-decoration: underline; }
    .track { position: relative; height: 14px; }
    .track::before { content: ''; position: absolute; top: -4px; bottom: -4px; left: var(--axis); width: 1px; background-color: var(--border-primary, var(--text-subdued)); }
    .fill { position: absolute; top: 0; bottom: 0; min-width: 2px; border-radius: 4px; background-color: var(--c);
      transform-origin: var(--origin); animation: grow 420ms cubic-bezier(0.2, 0.8, 0.2, 1) both; }
    @keyframes grow { from { transform: scaleX(0); } }
    .value { display: inline-flex; align-items: center; justify-content: flex-end; gap: 4px; font-weight: var(--font-weight-semibold);
      font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--c); }
    .up { --c: var(--amount-in); --origin: left; }
    .down { --c: var(--amount-out); --origin: right; }
    @media (max-width: 640px) { .bar-row { grid-template-columns: minmax(0, 1fr) auto; } .track { grid-column: 1 / -1; grid-row: 2; } }
    @media (prefers-reduced-motion: reduce) { .fill { animation: none; } }
  `,
  template: `
    <div class="head" [style.--t]="total() < 0 ? 'var(--amount-out)' : 'var(--amount-in)'">
      <relay-icon [name]="total() < 0 ? 'trending-down' : 'trending-up'" />Movimientos de mercado
      <strong class="privacy-sensitive">{{ money(total(), true) }}</strong>
    </div>
    <p class="desc">Revalorización de las carteras gestionadas en el periodo; no cuenta como ingreso ni gasto.</p>
    @let chart = data();
    @if (chart.gains > 0 && chart.losses < 0) {
      <div class="chips">
        <span class="chip up"><relay-icon name="arrow-up-right" />Ganancias <strong class="privacy-sensitive">{{ money(chart.gains, true) }}</strong></span>
        <span class="chip down"><relay-icon name="arrow-down-right" />Pérdidas <strong class="privacy-sensitive">{{ money(chart.losses, true) }}</strong></span>
      </div>
    }
    <div class="market" role="list" [style.--axis]="chart.axis + '%'">
      @for (bar of chart.bars; track bar.account_id) {
        <div class="bar-row" role="listitem" [class.up]="bar.value >= 0" [class.down]="bar.value < 0">
          <a class="acc" [routerLink]="['/accounts', bar.account_id]" [title]="bar.name">{{ bar.name }}</a>
          <span class="track" aria-hidden="true"><span class="fill" [style.left.%]="bar.left" [style.width.%]="bar.width"></span></span>
          <span class="value privacy-sensitive"><relay-icon [name]="bar.value < 0 ? 'trending-down' : 'trending-up'" />{{ money(bar.value, true, bar.currency) }}</span>
        </div>
      }
    </div>
  `,
})
export class BreakdownMarket {
  readonly valuations = input.required<Valuation[]>();
  readonly currency = input.required<string>();

  protected readonly data = computed(() => marketBars(this.valuations()));
  protected readonly total = computed(() => this.data().gains + this.data().losses);

  protected money(value: number, sign = false, currency = this.currency()): string {
    return formatMoney(Math.round(value * minorUnits(currency)), currency, { sign });
  }
}
