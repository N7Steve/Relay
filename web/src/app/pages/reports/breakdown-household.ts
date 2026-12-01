import { Component, computed, input } from '@angular/core';
import type { Params } from '@angular/router';
import { RouterLink } from '@angular/router';
import { formatMoney, isoDate, minorUnits } from '../../core/format';
import type { ReportPeriod } from '../../core/reports';
import { UNCATEGORIZED, emptyFilters, filtersToParams } from '../../core/transaction-filters';
import { Icon } from '../../shared/icon';
import { type HouseholdExpenseCategory, type HouseholdExpenses, groupLabel, shareOf } from './breakdown-api';

/** Movements of a household category in the period, on the household accounts it comes from. */
export function householdCategoryParams(row: Pick<HouseholdExpenseCategory, 'category_id' | 'account_ids'>, period: Pick<ReportPeriod, 'start' | 'end'>): Params {
  return filtersToParams({
    ...emptyFilters(),
    accountIds: row.account_ids,
    categoryIds: [row.category_id ?? UNCATEGORIZED],
    period: 'custom',
    from: isoDate(period.start),
    to: isoDate(period.end),
  });
}

/**
 * "Gastos del hogar" of the transactions breakdown: the user's share of the
 * expenses of their household accounts by category. It stays apart from the
 * personal income, expenses and totals above it.
 */
@Component({
  selector: 'relay-breakdown-household',
  imports: [Icon, RouterLink],
  styles: `
    :host { display: block; --tone: var(--amount-out); }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 0 0 6px; font-size: 15px; font-weight: var(--font-weight-medium); }
    .head relay-icon { color: var(--tone); }
    .head .label { font-size: 12.5px; font-weight: 400; color: var(--text-secondary); }
    .head strong { color: var(--tone); font-weight: var(--font-weight-semibold); }
    .list { border-radius: 12px; box-shadow: var(--shadow-border-xs); }
    .row + .row { border-top: 1px solid var(--border-secondary); }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(3rem, 9rem) 4rem minmax(6.5rem, auto); align-items: center; gap: 12px;
      padding: 7px 12px 7px 8px; border-radius: 12px; color: inherit; text-decoration: none; }
    .row:hover { background-color: var(--color-surface-hover, var(--color-surface-inset)); }
    .row:hover .name strong { text-decoration: underline; }
    .name { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; min-width: 0; }
    .name strong { overflow: hidden; font-weight: var(--font-weight-medium); text-overflow: ellipsis; white-space: nowrap; }
    .dot { display: grid; place-items: center; flex-shrink: 0; width: 28px; height: 28px; border-radius: 999px; font-size: 14px;
      color: var(--c); background-color: color-mix(in oklab, var(--c) 12%, transparent); }
    .whole { flex-shrink: 0; padding: 1px 8px; border-radius: 999px; font-size: 12px; color: var(--text-secondary);
      background-color: var(--color-surface-inset); white-space: nowrap; }
    .meter { height: 6px; overflow: hidden; border-radius: 999px; background-color: var(--color-container-inset); }
    .meter span { display: block; height: 100%; border-radius: inherit; background-color: var(--c); }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .share { font-size: 12.5px; color: var(--text-secondary); }
    .total { font-weight: var(--font-weight-semibold); color: var(--tone); }
    @media (max-width: 640px) {
      .row { grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
      .row .meter, .row .share { display: none; }
    }
  `,
  template: `
    <p class="head"><relay-icon name="house" />Gastos del hogar
      <span class="label">Tu parte de los gastos comunes</span>
      <strong class="privacy-sensitive">{{ money(data().total) }}</strong></p>
    <div class="list">
      @for (row of data().categories; track row.key) {
        @let color = row.color || 'var(--color-gray-400)';
        <a class="row" routerLink="/transactions" [queryParams]="params(row)" [title]="'Ver los movimientos de ' + name(row) + ' en el hogar'">
          <span class="name">
            <span class="dot" [style.--c]="color"><relay-icon [name]="row.icon || 'shapes'" /></span>
            <strong>{{ name(row) }}</strong>
            <span class="whole privacy-sensitive" title="Total del hogar">de {{ money(row.household_total) }}</span>
          </span>
          <span class="meter" aria-hidden="true" [style.--c]="color"><span [style.width.%]="width(row.total)"></span></span>
          <span class="num share">{{ share(row.total) }}</span>
          <span class="num total privacy-sensitive">{{ money(row.total) }}</span>
        </a>
      }
    </div>
  `,
})
export class BreakdownHousehold {
  readonly data = input.required<HouseholdExpenses>();
  readonly currency = input.required<string>();
  readonly period = input.required<ReportPeriod>();

  private readonly max = computed(() => Math.max(0, ...this.data().categories.map((row) => Number(row.total))));

  protected params(row: HouseholdExpenseCategory): Params {
    return householdCategoryParams(row, this.period());
  }

  protected name(row: HouseholdExpenseCategory): string {
    return groupLabel(row);
  }

  protected money(value: string): string {
    return formatMoney(Math.round(Number(value) * minorUnits(this.currency())), this.currency());
  }

  protected share(value: string): string {
    return shareOf(value, this.data().total);
  }

  protected width(value: string): number {
    const max = this.max();
    return max > 0 ? Math.max(0, Math.min(100, (Number(value) / max) * 100)) : 0;
  }
}
