import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { type Params, RouterLink } from '@angular/router';
import { isoDate } from '../../core/format';
import type { CountRow } from '../../core/reports';
import { emptyFilters, filtersToParams } from '../../core/transaction-filters';
import { Transactions } from '../../core/transactions';
import { Icon } from '../../shared/icon';
import { amount, percent } from './format';
import { REPORT_SECTION_STYLES } from './section-styles';

const RANK_TONES = [
  'var(--color-blue-500)', 'var(--color-violet-500)', 'var(--color-green-500)', 'var(--color-orange-500)',
  'var(--color-indigo-500)', 'var(--color-yellow-500)', 'var(--color-red-500)',
];

/** Merchants or tags of the period, biggest first, each linked to its movements. */
@Component({
  selector: 'relay-report-counts',
  imports: [NgTemplateOutlet, RouterLink, Icon],
  template: `
    @if (rows().length) {
      <div class="count-list">
        <div class="count-row count-row--head">
          <span></span><span>Nombre</span><span class="num">Peso</span><span class="num">Movs.</span><span class="num">Media</span><span class="num">Total</span>
        </div>
        @for (row of rows(); track (row.merchant_id ?? row.tag_id ?? '') + ':' + row.name; let i = $index) {
          @if (movementsLink(row); as params) {
            <a class="count-row count-row--link" routerLink="/transactions" [queryParams]="params"
              [title]="'Ver los movimientos de ' + countName(row) + ' en este periodo'">
              <ng-container *ngTemplateOutlet="countCells; context: { row: row, i: i }" />
            </a>
          } @else {
            <div class="count-row">
              <ng-container *ngTemplateOutlet="countCells; context: { row: row, i: i }" />
            </div>
          }
        }
      </div>
    } @else {
      <p class="empty-list muted">Sin datos en este periodo.</p>
    }

    <ng-template #countCells let-row="row" let-i="i">
      @if (kind() === 'merchant') {
        @if (!row.merchant_id) {
          <span class="count-avatar count-avatar--none" title="Movimientos sin comercio asignado"><relay-icon name="store" /></span>
        } @else if (merchantLogo(row); as logo) {
          <img class="count-logo" [src]="logo" alt="" width="28" height="28" loading="lazy" />
        } @else {
          <span class="count-avatar" [style.--tone]="rankTone(i)">{{ initial(row.name) }}</span>
        }
      } @else {
        <span class="count-avatar count-avatar--tag" [style.--tone]="tagColor(row)"><relay-icon name="tag" /></span>
      }
      <span class="count-name">
        <strong class="truncate" [class.muted]="!row.name">{{ countName(row) }}</strong>
        <span class="breakdown-bar"><span [style.width.%]="relativeTo(row)" [style.background-color]="kind() === 'tag' ? tagColor(row) : rankTone(i)"></span></span>
      </span>
      <span class="num muted">{{ weightOf(row) }}</span>
      <span class="num muted">{{ row.transactions_count }}</span>
      <span class="num muted privacy-sensitive">{{ amount(row.average, currency()) }}</span>
      <span class="num strong privacy-sensitive">{{ amount(row.amount, currency()) }}</span>
    </ng-template>
  `,
  styles: [
    REPORT_SECTION_STYLES,
    `
      .count-list { display: flex; flex-direction: column; }
      .count-row { display: grid; grid-template-columns: 32px minmax(10rem, 1fr) 4rem 4rem minmax(6rem, auto) minmax(7rem, auto);
        align-items: center; gap: 14px; padding: 9px 6px; border-bottom: 1px solid var(--border-secondary); font-size: 14px; }
      .count-row:last-child { border-bottom: 0; }
      .count-row--link { color: inherit; text-decoration: none; border-radius: 8px; transition: background-color 120ms ease; }
      .count-row--link:hover { background-color: var(--color-container-inset); }
      .count-row--link:hover .count-name strong { text-decoration: underline; }
      .count-row--head { padding-top: 0; font-size: 12px; color: var(--text-secondary); }
      .count-row .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .count-name { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
      .count-name strong { font-weight: var(--font-weight-medium); }
      .count-name small { font-size: 12px; }
      .count-name .breakdown-bar { height: 4px; max-width: 22rem; }
      .count-logo { width: 28px; height: 28px; border-radius: 8px; object-fit: cover; background-color: var(--color-white, #fff); }
      .count-avatar { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; font-size: 12px; font-weight: var(--font-weight-semibold);
        color: var(--tone); background-color: color-mix(in srgb, var(--tone) 15%, transparent); }
      .count-avatar--tag, .count-avatar--none { font-size: 14px; }
      .count-avatar--none { color: var(--text-subdued); background-color: var(--color-surface-inset); }
      @media (max-width: 760px) {
        .count-row { grid-template-columns: 28px 1fr auto; }
        .count-row > .num:not(:last-child) { display: none; }
      }
    `,
  ],
})
export class ReportCounts {
  readonly kind = input.required<'merchant' | 'tag'>();
  readonly rows = input.required<CountRow[]>();
  readonly currency = input.required<string>();
  readonly flow = input.required<'expenses' | 'income'>();
  /** The days the figures cover (up to today). */
  readonly period = input.required<{ start: Date; end: Date }>();
  private readonly tx = inject(Transactions);
  protected readonly amount = amount;

  private readonly merchantLogos = computed(() => new Map(this.tx.merchants().map((merchant) => [merchant.id, merchant.logo_url])));
  private readonly tagColors = computed(() => new Map(this.tx.tags().map((tag) => [tag.id, tag.color])));

  protected initial(name: string | null): string {
    return (name ?? '').trim().charAt(0).toUpperCase() || '?';
  }

  /** Movements without merchant come in a row without name. */
  protected countName(row: CountRow): string {
    return row.name || (this.kind() === 'merchant' ? 'Sin comercio' : 'Sin nombre');
  }

  protected rankTone(index: number): string {
    return RANK_TONES[index % RANK_TONES.length];
  }

  /** Transactions behind a merchant or tag row: same period and flow (null for rows without one). */
  protected movementsLink(row: CountRow): Params | null {
    const kind = this.kind();
    const id = kind === 'merchant' ? row.merchant_id : row.tag_id;
    if (!id) return null;
    const { start, end } = this.period();
    return filtersToParams({
      ...emptyFilters(),
      [kind === 'merchant' ? 'merchantIds' : 'tagIds']: [id],
      types: [this.flow() === 'expenses' ? 'expense' : 'income'],
      period: 'custom',
      from: isoDate(start),
      to: isoDate(end),
    });
  }

  protected merchantLogo(row: CountRow): string | null {
    return row.merchant_id ? (this.merchantLogos().get(row.merchant_id) ?? null) : null;
  }

  protected tagColor(row: CountRow): string {
    return (row.tag_id && this.tagColors().get(row.tag_id)) || 'var(--color-gray-400)';
  }

  protected relativeTo(row: CountRow): number {
    const max = Math.max(1, ...this.rows().map((item) => Number(item.amount)));
    return (Number(row.amount) / max) * 100;
  }

  protected weightOf(row: CountRow): string {
    if (row.weight !== undefined && row.weight !== null) return percent(String(row.weight));
    const total = this.rows().reduce((sum, item) => sum + Number(item.amount), 0);
    return total > 0 ? percent(String((Number(row.amount) / total) * 100)) : '—';
  }
}
