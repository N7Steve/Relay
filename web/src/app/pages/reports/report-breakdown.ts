import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { formatMoney, isoDate, minorUnits } from '../../core/format';
import type { ReportPeriod } from '../../core/reports';
import { Icon } from '../../shared/icon';
import { downloadText } from '../settings/admin-api';
import {
  BREAKDOWN_SECTIONS,
  type BreakdownGroup,
  type BreakdownSort,
  BreakdownApi,
  type BreakdownType,
  type TransactionsBreakdown,
  groupLabel,
  shareOf,
} from './breakdown-api';
import { BreakdownMovementsList } from './breakdown-movements';
import { SheetsDialog } from './sheets-dialog';

/** Groups ordered by amount or by number of movements, like the classic table headers. */
export function sortGroups<T extends { total: string; count: number }>(rows: readonly T[], by: BreakdownSort, direction: 'asc' | 'desc'): T[] {
  const value = (row: T) => (by === 'count' ? row.count : Number(row.total));
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => (value(a) - value(b)) * sign);
}

/** "1 movimiento" / "12 movimientos". */
export function movementsLabel(count: number): string {
  return `${count.toLocaleString('es-ES')} ${count === 1 ? 'movimiento' : 'movimientos'}`;
}

/** Bar width (0–100) of a value against the largest one. */
export function barWidth(value: string, max: number): number {
  return max > 0 ? Math.max(0, Math.min(100, (Number(value) / max) * 100)) : 0;
}

/**
 * The classic "Desglose de actividad": gross income, expenses and transfers
 * to accounts outside your finances by category. Categories fold out into
 * their subcategories and every row's "N movimientos" lists its movements
 * inline; portfolio market movements and the CSV / Google Sheets exports
 * follow.
 */
@Component({
  selector: 'relay-report-breakdown',
  imports: [Icon, RouterLink, SheetsDialog, BreakdownMovementsList],
  styles: `
    :host { display: flex; flex-direction: column; gap: 20px; }
    .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .tools .spacer { flex: 1; }
    .switch { display: inline-flex; align-items: center; gap: 8px; font-size: 13.5px; color: var(--text-secondary); cursor: pointer; }
    .switch input { flex-shrink: 0; width: 16px; height: 16px; accent-color: var(--color-indigo-500); }
    .sort { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-secondary); }
    .head { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; font-size: 15px; font-weight: var(--font-weight-medium); }
    .head relay-icon { color: var(--tone); }
    .head strong { color: var(--tone); font-weight: var(--font-weight-semibold); }
    .list { border-radius: 12px; box-shadow: var(--shadow-border-xs); }
    .item + .item { border-top: 1px solid var(--border-secondary); }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(3rem, 9rem) 4rem minmax(6.5rem, auto); align-items: center; gap: 12px;
      padding: 7px 12px 7px 8px; border-radius: 12px; cursor: pointer; }
    .row:hover { background-color: var(--color-surface-hover, var(--color-surface-inset)); }
    .row.sub { padding-left: 30px; border-radius: 0; }
    .subs { border-top: 1px dashed var(--border-secondary); }
    .name { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; min-width: 0; }
    .toggle { display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; padding: 2px; border: 0; border-radius: 6px;
      font: inherit; color: inherit; background: none; cursor: pointer; text-align: left; }
    .toggle strong { overflow: hidden; font-weight: var(--font-weight-medium); text-overflow: ellipsis; white-space: nowrap; }
    .caret { flex-shrink: 0; color: var(--text-subdued); transition: transform 150ms ease; }
    .toggle[aria-expanded='true'] .caret { transform: rotate(90deg); }
    .dot { display: grid; place-items: center; flex-shrink: 0; width: 28px; height: 28px; border-radius: 999px; font-size: 14px;
      color: var(--c); background-color: color-mix(in oklab, var(--c) 12%, transparent); }
    .sub .dot { width: 24px; height: 24px; font-size: 12px; }
    .count { flex-shrink: 0; padding: 1px 8px; border: 0; border-radius: 999px; font: inherit; font-size: 12px; color: var(--text-secondary);
      background-color: var(--color-surface-inset); cursor: pointer; white-space: nowrap; }
    .count:hover, .count[aria-expanded='true'] { color: var(--text-primary); text-decoration: underline; }
    .meter { height: 6px; overflow: hidden; border-radius: 999px; background-color: var(--color-container-inset); }
    .meter span { display: block; height: 100%; border-radius: inherit; background-color: var(--c); }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .share { font-size: 12.5px; color: var(--text-secondary); }
    .total { font-weight: var(--font-weight-semibold); }
    .sub .total { font-weight: var(--font-weight-medium); }
    .transfer { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
    .transfer strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--font-weight-medium); }
    .transfer relay-icon { flex-shrink: 0; color: var(--text-subdued); }
    .foot, .desc { margin: 0; font-size: 12.5px; color: var(--text-subdued); }
    .desc { margin: -2px 0 8px; }
    .acc { color: var(--text-primary); font-weight: var(--font-weight-medium); text-decoration: none; }
    .acc:hover { text-decoration: underline; }
    .skeleton-row { margin: 8px 0; }
    @media (max-width: 640px) {
      .row { grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
      .row .meter, .row .share { display: none; }
      .row.sub { padding-left: 18px; }
    }
    @media print { .tools, .count { display: none; } }
  `,
  template: `
    <div class="tools">
      <label class="switch">
        <input type="checkbox" [checked]="adjust()" (change)="adjust.set($any($event.target).checked)" />
        Ajustar gastos compartidos (solo tu parte)
      </label>
      <span class="spacer"></span>
      <span class="sort">Ordenar por
        <span class="segmented segmented--small" role="radiogroup" aria-label="Ordenar categorías">
          <button type="button" role="radio" [class.active]="sortBy() === 'amount'" [attr.aria-checked]="sortBy() === 'amount'" (click)="sort('amount')">Importe
            @if (sortBy() === 'amount') {<relay-icon [name]="direction() === 'desc' ? 'arrow-down' : 'arrow-up'" />}</button>
          <button type="button" role="radio" [class.active]="sortBy() === 'count'" [attr.aria-checked]="sortBy() === 'count'" (click)="sort('count')">Movimientos
            @if (sortBy() === 'count') {<relay-icon [name]="direction() === 'desc' ? 'arrow-down' : 'arrow-up'" />}</button>
        </span>
      </span>
      <button type="button" class="button button--outline button--small" [disabled]="exporting()" (click)="exportCsv()">
        <relay-icon [name]="exporting() ? 'loader-circle' : 'download'" [class.spin]="exporting()" />CSV
      </button>
      <button type="button" class="button button--outline button--small" (click)="sheets.set(true)">
        <relay-icon name="external-link" />Google Sheets
      </button>
    </div>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    @if (data(); as d) {
      @for (section of sections(); track section.type) {
        <div [style.--tone]="section.tone">
          <p class="head"><relay-icon [name]="section.icon" />{{ section.title }}
            @if (section.type !== 'transfer') {<strong class="privacy-sensitive">{{ amount(d.totals[section.type], d.currency) }}</strong>}</p>
          <div class="list">
            @for (group of section.rows; track group.key) {
              @let key = section.type + ':' + group.key;
              @let color = group.color || 'var(--color-gray-400)';
              <div class="item">
                <div class="row" (click)="primary(key, group)">
                  <span class="name">
                    <button type="button" class="toggle" [attr.aria-expanded]="isOpen(key, group)" (click)="$event.stopPropagation(); primary(key, group)"
                      [attr.aria-label]="(group.subcategories.length ? 'Subcategorías de ' : 'Movimientos de ') + name(group)">
                      <relay-icon name="chevron-right" class="caret" />
                      @if (group.transfer; as t) {
                        <span class="transfer"><strong>{{ t.from.name }}</strong><relay-icon name="arrow-right" /><strong>{{ t.to.name }}</strong></span>
                      } @else {
                        <span class="dot" [style.--c]="color"><relay-icon [name]="group.icon || 'shapes'" /></span>
                        <strong>{{ name(group) }}</strong>
                      }
                    </button>
                    <button type="button" class="count" [attr.aria-expanded]="open().has('m:' + key)" (click)="$event.stopPropagation(); toggle('m:' + key)">
                      {{ movements(group.count) }}</button>
                  </span>
                  <span class="meter" aria-hidden="true" [style.--c]="group.transfer ? 'var(--text-subdued)' : color"><span [style.width.%]="width(group.total, section.max)"></span></span>
                  <span class="num share">{{ section.type === 'transfer' ? '' : share(group.total, d.totals[section.type]) }}</span>
                  <span class="num total privacy-sensitive" [style.color]="tone(group, section.tone)">{{ amount(group.total, d.currency) }}</span>
                </div>
                @if (open().has('m:' + key)) {
                  <relay-breakdown-movements [period]="period()" [row]="{ groupKey: group.key, type: group.type }" [adjust]="adjust()"
                    [label]="name(group)" [expected]="group.count" [tone]="tone(group, section.tone)" [showCategory]="group.subcategories.length > 0"
                    (changed)="reload()" />
                }
                @if (group.subcategories.length && open().has('s:' + key)) {
                  <div class="subs">
                    @for (sub of sorted(group.subcategories); track sub.category_id) {
                      @let subKey = 'm:' + key + ':' + sub.category_id;
                      <div class="row sub" (click)="toggle(subKey)">
                        <span class="name">
                          <button type="button" class="toggle" [attr.aria-expanded]="open().has(subKey)" (click)="$event.stopPropagation(); toggle(subKey)"
                            [attr.aria-label]="'Movimientos de ' + sub.name">
                            <relay-icon name="chevron-right" class="caret" />
                            <span class="dot" [style.--c]="sub.color || color"><relay-icon [name]="sub.icon || 'shapes'" /></span>
                            <strong>{{ sub.name }}</strong>
                          </button>
                          <button type="button" class="count" [attr.aria-expanded]="open().has(subKey)" (click)="$event.stopPropagation(); toggle(subKey)">
                            {{ movements(sub.count) }}</button>
                        </span>
                        <span class="meter" aria-hidden="true" [style.--c]="sub.color || color"><span [style.width.%]="width(sub.total, Number(group.total))"></span></span>
                        <span class="num share">{{ section.type === 'transfer' ? '' : share(sub.total, d.totals[section.type]) }}</span>
                        <span class="num total privacy-sensitive" [style.color]="tone(group, section.tone)">{{ amount(sub.total, d.currency) }}</span>
                      </div>
                      @if (open().has(subKey)) {
                        <relay-breakdown-movements [period]="period()" [row]="{ groupKey: group.key, type: group.type, subcategoryId: sub.category_id }"
                          [adjust]="adjust()" [label]="sub.name" [expected]="sub.count" [tone]="tone(group, section.tone)" (changed)="reload()" />
                      }
                    }
                  </div>
                }
              </div>
            }
          </div>
        </div>
      } @empty {
        <p class="muted small">No hay actividad en este periodo.</p>
      }
      @if (sections().length) {
        <p class="foot">{{ movements(entriesCount()) }} en el periodo. Pulsa una categoría para ver sus subcategorías y «movimientos» para listarlos.</p>
      }

      @if (d.valuations.length) {
        <div [style.--tone]="valuationTotal() < 0 ? 'var(--amount-out)' : 'var(--amount-in)'">
          <p class="head"><relay-icon [name]="valuationTotal() < 0 ? 'trending-down' : 'trending-up'" />Movimientos de mercado
            <strong class="privacy-sensitive">{{ signed(String(valuationTotal()), d.currency) }}</strong></p>
          <p class="desc">Revalorización de las carteras gestionadas en el periodo; no cuenta como ingreso ni gasto.</p>
          <div class="list">
            @for (row of d.valuations; track row.account_id) {
              <div class="item">
                <div class="row">
                  <span class="name"><a class="acc truncate" [routerLink]="['/accounts', row.account_id]">{{ row.name }}</a></span>
                  <span></span><span></span>
                  <span class="num total privacy-sensitive" [style.color]="Number(row.amount.amount) < 0 ? 'var(--amount-out)' : 'var(--amount-in)'">
                    {{ signed(row.amount.amount, row.amount.currency) }}</span>
                </div>
              </div>
            }
          </div>
        </div>
      }
    } @else {
      @for (block of [1, 2]; track block) {
        <div>
          <p class="skeleton skeleton-line short"></p>
          @for (row of [1, 2, 3, 4]; track row) {<p class="skeleton skeleton-row"></p>}
        </div>
      }
    }

    @if (sheets()) {
      <relay-sheets-dialog [period]="period()" (closed)="sheets.set(false)" />
    }
  `,
})
export class ReportBreakdown {
  private readonly api = inject(BreakdownApi);
  readonly period = input.required<ReportPeriod>();

  protected readonly Number = Number;
  protected readonly String = String;
  protected readonly data = signal<TransactionsBreakdown | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly adjust = signal(false);
  protected readonly sortBy = signal<BreakdownSort>('amount');
  protected readonly direction = signal<'asc' | 'desc'>('desc');
  /** Open rows: "s:<type>:<key>" shows subcategories, "m:<type>:<key>[:<sub>]" lists movements. */
  protected readonly open = signal(new Set<string>());
  protected readonly exporting = signal(false);
  protected readonly sheets = signal(false);
  private readonly revision = signal(0);
  private generation = 0;

  protected readonly sections = computed(() => {
    const d = this.data();
    if (!d) return [];
    return BREAKDOWN_SECTIONS.map((section) => {
      const rows = sortGroups(
        d.groups.filter((group) => group.type === section.type),
        this.sortBy(),
        this.direction(),
      );
      return { ...section, rows, max: Math.max(0, ...rows.map((row) => Number(row.total))) };
    }).filter((section) => section.rows.length > 0);
  });
  protected readonly entriesCount = computed(() => (this.data()?.groups ?? []).reduce((sum, group) => sum + group.count, 0));
  protected readonly valuationTotal = computed(() => (this.data()?.valuations ?? []).reduce((sum, row) => sum + Number(row.amount.amount), 0));

  constructor() {
    effect(() => {
      const period = this.period();
      const adjust = this.adjust();
      this.revision();
      untracked(() => void this.load(period, adjust));
    });
  }

  private async load(period: ReportPeriod, adjust: boolean): Promise<void> {
    const generation = ++this.generation;
    const current = this.data();
    // A new period starts folded; a reload or the shared-expenses switch keeps the open rows in place.
    if (current?.period.start_date !== isoDate(period.start) || current?.period.end_date !== isoDate(period.end)) {
      this.data.set(null);
      this.open.set(new Set());
    }
    this.error.set(null);
    try {
      const data = await this.api.breakdown(period, { adjustSharedExpenses: adjust });
      if (generation === this.generation) this.data.set(data);
    } catch (err) {
      if (generation === this.generation) this.error.set(errorMessage(err));
    }
  }

  /** A movement changed in the drawer: refresh the figures, keeping open rows. */
  protected reload(): void {
    this.revision.update((value) => value + 1);
  }

  protected sorted<T extends { total: string; count: number }>(rows: readonly T[]): T[] {
    return sortGroups(rows, this.sortBy(), this.direction());
  }

  protected sort(by: BreakdownSort): void {
    if (this.sortBy() === by) this.direction.set(this.direction() === 'desc' ? 'asc' : 'desc');
    else {
      this.sortBy.set(by);
      this.direction.set('desc');
    }
  }

  protected toggle(key: string): void {
    const next = new Set(this.open());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.open.set(next);
  }

  /** Categories with subcategories fold out; any other row lists its movements. */
  protected primary(key: string, group: BreakdownGroup): void {
    this.toggle(group.subcategories.length ? `s:${key}` : `m:${key}`);
  }

  protected isOpen(key: string, group: BreakdownGroup): boolean {
    return this.open().has(group.subcategories.length ? `s:${key}` : `m:${key}`);
  }

  /** Transfers to an excluded account leave your finances; from one, they enter. */
  protected tone(group: BreakdownGroup, sectionTone: string): string | null {
    if (group.transfer) return group.transfer.direction === 'out' ? 'var(--amount-out)' : 'var(--amount-in)';
    return group.type === 'transfer' ? null : sectionTone;
  }

  protected amount(value: string, currency: string): string {
    return formatMoney(Math.round(Number(value) * minorUnits(currency)), currency);
  }

  protected signed(value: string, currency: string): string {
    return formatMoney(Math.round(Number(value) * minorUnits(currency)), currency, { sign: true });
  }

  protected name(group: BreakdownGroup): string {
    return group.transfer ? `${group.transfer.from.name} → ${group.transfer.to.name}` : groupLabel(group);
  }

  protected share(value: string, total: string): string {
    return shareOf(value, total);
  }

  protected width(value: string, max: number): number {
    return barWidth(value, max);
  }

  protected movements(count: number): string {
    return movementsLabel(count);
  }

  protected async exportCsv(): Promise<void> {
    this.exporting.set(true);
    try {
      const file = await this.api.exportCsv(this.period());
      downloadText(file.filename, file.csv, file.content_type);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.exporting.set(false);
    }
  }
}

export type { BreakdownType };
