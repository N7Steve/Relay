import { Component, computed, input, output, signal } from '@angular/core';
import { formatMoney, minorUnits } from '../../core/format';
import type { ReportPeriod } from '../../core/reports';
import { Icon } from '../../shared/icon';
import { type BreakdownGroup, groupLabel, shareOf } from './breakdown-api';
import { BreakdownMovementsList } from './breakdown-movements';

export type TransferDirection = 'out' | 'in' | 'other';

export interface TransferRow {
  group: BreakdownGroup;
  direction: TransferDirection;
  /** The account outside your finances (or the bucket name), and yours. */
  counterpart: string;
  own: string | null;
  total: number;
}

export interface TransferBlock {
  direction: TransferDirection;
  title: string;
  rows: TransferRow[];
  total: number;
  count: number;
}

/**
 * Transfers to and from accounts outside your finances, split into money
 * sent and received, largest first. A pair's counterpart is the outside
 * account: the destination of what you send, the origin of what you receive.
 * Rows without a linked transfer (the server's fallback bucket) go apart.
 */
export function transferBlocks(groups: readonly BreakdownGroup[]): TransferBlock[] {
  const rows = groups.map<TransferRow>((group) => {
    const transfer = group.transfer;
    const direction: TransferDirection = transfer ? transfer.direction : 'other';
    return {
      group,
      direction,
      counterpart: transfer ? (direction === 'out' ? transfer.to.name : transfer.from.name) : groupLabel(group),
      own: transfer ? (direction === 'out' ? transfer.from.name : transfer.to.name) : null,
      total: Math.abs(Number(group.total)),
    };
  });
  const titles: Record<TransferDirection, string> = { out: 'Enviado fuera', in: 'Recibido de fuera', other: 'Sin transferencia enlazada' };
  return (['out', 'in', 'other'] as const)
    .map((direction) => {
      const list = rows.filter((row) => row.direction === direction).sort((a, b) => b.total - a.total);
      return {
        direction,
        title: titles[direction],
        rows: list,
        total: list.reduce((sum, row) => sum + row.total, 0),
        count: list.reduce((sum, row) => sum + row.group.count, 0),
      };
    })
    .filter((block) => block.rows.length > 0);
}

const TONES: Record<TransferDirection, string> = { out: 'var(--amount-out)', in: 'var(--amount-in)', other: 'var(--text-secondary)' };
const ICONS: Record<TransferDirection, string> = { out: 'arrow-up-right', in: 'arrow-down-left', other: 'arrow-right-left' };

/**
 * "Transferencias fuera de tus finanzas" of the transactions breakdown: what
 * left for and arrived from accounts outside your finances, with totals per
 * direction and per outside account; each row lists its movements inline.
 */
@Component({
  selector: 'relay-breakdown-transfers',
  imports: [Icon, BreakdownMovementsList],
  styles: `
    :host { display: flex; flex-direction: column; gap: 12px; }
    .head { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: var(--font-weight-medium); }
    .head relay-icon { color: var(--text-secondary); }
    .head strong { font-weight: var(--font-weight-semibold); }
    .desc { margin: -8px 0 0; font-size: 12.5px; color: var(--text-subdued); }
    .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); gap: 10px; }
    .tile { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px;
      background-color: color-mix(in oklab, var(--t) 7%, var(--color-container)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--t) 18%, transparent); }
    .tile > div { display: flex; flex-direction: column; min-width: 0; }
    .tile span { font-size: 12px; color: var(--text-secondary); }
    .tile strong { font-size: 17px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .tile small { font-size: 11.5px; color: var(--text-subdued); }
    .glyph { display: grid; place-items: center; flex-shrink: 0; width: 30px; height: 30px; border-radius: 999px; font-size: 15px;
      color: var(--t); background-color: color-mix(in oklab, var(--t) 14%, transparent); }
    .block-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 4px 2px -4px; font-size: 12px;
      font-weight: var(--font-weight-semibold); letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-secondary); }
    .block-head span:last-child { font-weight: var(--font-weight-medium); letter-spacing: 0; text-transform: none; }
    .list { border-radius: 12px; box-shadow: var(--shadow-border-xs); }
    .item + .item { border-top: 1px solid var(--border-secondary); }
    .row { display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(3rem, 8rem) 3.5rem minmax(6.5rem, auto); align-items: center; gap: 12px;
      padding: 8px 12px 8px 10px; border-radius: 12px; cursor: pointer; }
    .row:hover { background-color: var(--color-surface-hover, var(--color-surface-inset)); }
    .who { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .name { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; padding: 0; border: 0; font: inherit; color: inherit;
      background: none; text-align: left; cursor: pointer; }
    .name strong { overflow: hidden; font-weight: var(--font-weight-medium); text-overflow: ellipsis; white-space: nowrap; }
    .caret { flex-shrink: 0; color: var(--text-subdued); transition: transform 150ms ease; }
    .name[aria-expanded='true'] .caret { transform: rotate(90deg); }
    .who small { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; font-size: 12px; color: var(--text-subdued); }
    .movs { padding: 0 7px; border: 0; border-radius: 999px; font: inherit; font-size: 11.5px; color: var(--text-secondary);
      background-color: var(--color-surface-inset); cursor: pointer; }
    .movs:hover, .movs[aria-expanded='true'] { color: var(--text-primary); text-decoration: underline; }
    .meter { height: 6px; overflow: hidden; border-radius: 999px; background-color: var(--color-container-inset); }
    .meter span { display: block; height: 100%; border-radius: inherit; background-color: var(--t); }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .share { font-size: 12.5px; color: var(--text-secondary); }
    .total { font-weight: var(--font-weight-semibold); color: var(--t); }
    @media (max-width: 640px) {
      .row { grid-template-columns: auto minmax(0, 1fr) auto; gap: 8px; }
      .row .meter, .row .share { display: none; }
    }
    @media print { .movs { display: none; } }
  `,
  template: `
    <p class="head"><relay-icon name="arrow-right-left" />Transferencias fuera de tus finanzas
      <strong class="privacy-sensitive" [style.color]="net() < 0 ? tones.out : net() > 0 ? tones.in : null">{{ money(net(), true) }}</strong></p>
    <p class="desc">Dinero que sale hacia cuentas que no cuentan en tus finanzas (de otras personas o excluidas) o que llega desde ellas.
      No cuenta como ingreso ni gasto.</p>
    <div class="tiles">
      @for (block of blocks(); track block.direction) {
        <div class="tile" [style.--t]="tones[block.direction]">
          <span class="glyph" aria-hidden="true"><relay-icon [name]="icons[block.direction]" /></span>
          <div><span>{{ block.title }}</span><strong class="privacy-sensitive">{{ money(block.total) }}</strong>
            <small>{{ movements(block.count) }} · {{ block.rows.length }} {{ block.rows.length === 1 ? 'cuenta' : 'cuentas' }}</small></div>
        </div>
      }
      @if (blocks().length > 1) {
        <div class="tile" style="--t: var(--color-indigo-500)">
          <span class="glyph" aria-hidden="true"><relay-icon name="scale" /></span>
          <div><span>Balance</span><strong class="privacy-sensitive">{{ money(net(), true) }}</strong><small>Recibido menos enviado</small></div>
        </div>
      }
    </div>

    @for (block of blocks(); track block.direction) {
      <p class="block-head"><span>{{ block.title }}</span><span>{{ block.direction === 'out' ? 'Destino' : block.direction === 'in' ? 'Origen' : '' }}</span></p>
      <div class="list" [style.--t]="tones[block.direction]">
        @for (row of block.rows; track row.group.key) {
          @let key = row.group.key;
          <div class="item">
            <div class="row" (click)="toggle(key)">
              <span class="glyph" aria-hidden="true"><relay-icon [name]="icons[row.direction]" /></span>
              <span class="who">
                <button type="button" class="name" [attr.aria-expanded]="open().has(key)" (click)="$event.stopPropagation(); toggle(key)"
                  [attr.aria-label]="'Movimientos con ' + row.counterpart">
                  <relay-icon name="chevron-right" class="caret" /><strong>{{ row.counterpart }}</strong>
                </button>
                <small>
                  @if (row.own) {<span>{{ row.direction === 'out' ? 'desde' : 'hacia' }} {{ row.own }}</span>}
                  <button type="button" class="movs" [attr.aria-expanded]="open().has(key)" (click)="$event.stopPropagation(); toggle(key)">
                    {{ movements(row.group.count) }}</button>
                </small>
              </span>
              <span class="meter" aria-hidden="true"><span [style.width.%]="width(row.total)"></span></span>
              <span class="num share">{{ share(row.total, block.total) }}</span>
              <span class="num total privacy-sensitive">{{ money(row.direction === 'out' ? -row.total : row.total, row.direction !== 'other') }}</span>
            </div>
            @if (open().has(key)) {
              <relay-breakdown-movements [period]="period()" [row]="{ groupKey: key, type: 'transfer' }" [adjust]="adjust()"
                [label]="row.counterpart" [expected]="row.group.count" [tone]="tones[row.direction]" (changed)="changed.emit()" />
            }
          </div>
        }
      </div>
    }
  `,
})
export class BreakdownTransfers {
  readonly groups = input.required<BreakdownGroup[]>();
  readonly currency = input.required<string>();
  readonly period = input.required<ReportPeriod>();
  readonly adjust = input(false);
  readonly changed = output<void>();

  protected readonly tones = TONES;
  protected readonly icons = ICONS;
  protected readonly open = signal(new Set<string>());
  protected readonly blocks = computed(() => transferBlocks(this.groups()));
  protected readonly net = computed(() =>
    this.blocks().reduce((sum, block) => sum + (block.direction === 'in' ? block.total : block.direction === 'out' ? -block.total : 0), 0),
  );
  private readonly max = computed(() => Math.max(0, ...this.blocks().flatMap((block) => block.rows.map((row) => row.total))));

  protected toggle(key: string): void {
    const next = new Set(this.open());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.open.set(next);
  }

  protected money(value: number, sign = false): string {
    return formatMoney(Math.round(value * minorUnits(this.currency())), this.currency(), { sign });
  }

  protected width(value: number): number {
    const max = this.max();
    return max > 0 ? Math.min(100, (value / max) * 100) : 0;
  }

  protected share(value: number, total: number): string {
    return shareOf(String(value), String(total));
  }

  protected movements(count: number): string {
    return `${count.toLocaleString('es-ES')} ${count === 1 ? 'movimiento' : 'movimientos'}`;
  }
}
