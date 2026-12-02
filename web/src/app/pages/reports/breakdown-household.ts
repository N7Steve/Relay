import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, output, signal } from '@angular/core';
import type { Params } from '@angular/router';
import { RouterLink } from '@angular/router';
import { formatMoney, isoDate, minorUnits } from '../../core/format';
import type { ReportPeriod } from '../../core/reports';
import { UNCATEGORIZED, emptyFilters, filtersToParams } from '../../core/transaction-filters';
import { Icon } from '../../shared/icon';
import { type HouseholdExpenseCategory, type HouseholdExpenses, groupLabel, movementsLabel, shareOf } from './breakdown-api';
import { BreakdownMovementsList } from './breakdown-movements';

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
  imports: [Icon, RouterLink, NgTemplateOutlet, BreakdownMovementsList],
  styles: `
    :host { display: block; --tone: var(--amount-out); }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin: 0 0 14px; padding: 0 16px 0 4px; font-size: 16px;
      font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; }
    .head relay-icon { color: var(--tone); }
    .head .label { font-size: 13px; font-weight: 400; letter-spacing: 0; color: var(--text-secondary); }
    .head strong { margin-left: auto; color: var(--tone); font-size: 17px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .list { border-radius: 14px; box-shadow: var(--shadow-border-xs); }
    .item + .item { border-top: 1px solid var(--border-secondary); }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(4rem, 10rem) 4.5rem minmax(7.5rem, auto); align-items: center; gap: 18px;
      min-height: 60px; padding: 12px 16px 12px 12px; border-radius: 14px; cursor: pointer; }
    .row:hover { background-color: var(--color-surface-hover, var(--color-surface-inset)); }
    .row.sub { min-height: 52px; padding-left: 40px; }
    .subs { border-top: 1px dashed var(--border-secondary); }
    .name { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; min-width: 0; }
    .name strong { overflow: hidden; font-size: 15px; font-weight: var(--font-weight-medium); text-overflow: ellipsis; white-space: nowrap; }
    .toggle, .count { color: inherit; background: none; border: 0; font: inherit; cursor: pointer; }
    .toggle { display: inline-flex; align-items: center; gap: 10px; min-width: 0; max-width: 100%; padding: 2px; text-align: left; }
    .toggle:focus-visible, .count:focus-visible { outline: 2px solid var(--color-indigo-500); outline-offset: 2px; }
    .caret { flex-shrink: 0; color: var(--text-subdued); transition: transform 150ms ease; }
    .toggle[aria-expanded='true'] .caret { transform: rotate(90deg); }
    .dot { display: grid; place-items: center; flex-shrink: 0; width: 34px; height: 34px; border-radius: 999px; font-size: 16px;
      color: var(--c); background-color: color-mix(in oklab, var(--c) 12%, transparent); }
    .whole { flex-shrink: 0; padding: 3px 10px; border-radius: 999px; font-size: 12.5px; line-height: 1.3; color: var(--text-secondary);
      background-color: var(--color-surface-inset); white-space: nowrap; }
    .count:hover, .count[aria-expanded='true'] { text-decoration: underline; }
    .transactions-link { display: inline-block; margin: 0 16px 12px 56px; font-size: 13px; }
    .meter { height: 8px; overflow: hidden; border-radius: 999px; background-color: var(--color-container-inset); }
    .meter span { display: block; height: 100%; border-radius: inherit; background-color: var(--c); }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .share { font-size: 13px; color: var(--text-secondary); }
    .total { font-size: 15px; font-weight: var(--font-weight-semibold); color: var(--tone); }
    @media (max-width: 640px) {
      .row { grid-template-columns: minmax(0, 1fr) auto; gap: 10px; min-height: 52px; padding: 10px 12px 10px 8px; }
      .row .meter, .row .share { display: none; }
      .row.sub { padding-left: 20px; }
      .transactions-link { margin-left: 16px; }
    }
  `,
  template: `
    <p class="head"><relay-icon name="house" />Gastos del hogar
      <span class="label">Tu parte de los gastos comunes</span>
      <strong class="privacy-sensitive">{{ money(data().total) }}</strong></p>
    <div class="list">
      @for (row of data().categories; track row.key) {
        @let moves = 'm:' + row.key;
        @let subs = 's:' + row.key;
        @let children = row.subcategories ?? [];
        <div class="item">
          <ng-container *ngTemplateOutlet="categoryRow; context: {
            $implicit: row, label: name(row), toggleKey: children.length ? subs : moves, moves, max: max(), whole: row.household_total
          }" />
          @if (open().has(moves)) {
            <relay-breakdown-movements [period]="period()" [row]="{ groupKey: row.key, type: 'household' }"
              [label]="name(row)" [expected]="row.count ?? 3" [showCategory]="children.length > 0" tone="var(--tone)" (changed)="changed.emit()" />
            <a class="transactions-link" routerLink="/transactions" [queryParams]="params(row)">Ver en Movimientos</a>
          }
          @if (children.length && open().has(subs)) {
            <div class="subs">
              @for (child of children; track child.category_id) {
                @let childMoves = moves + ':' + child.category_id;
                <ng-container *ngTemplateOutlet="categoryRow; context: {
                  $implicit: child, label: child.name, toggleKey: childMoves, moves: childMoves, max: number(row.total), sub: true
                }" />
                @if (open().has(childMoves)) {
                  <relay-breakdown-movements [period]="period()" [row]="{ groupKey: row.key, type: 'household', subcategoryId: child.category_id }"
                    [label]="child.name" [expected]="child.count" tone="var(--tone)" (changed)="changed.emit()" />
                }
              }
            </div>
          }
        </div>
      }
    </div>
    <ng-template #categoryRow let-row let-label="label" let-toggleKey="toggleKey" let-moves="moves" let-max="max" let-whole="whole" let-sub="sub">
      @let color = row.color || 'var(--color-gray-400)';
      <div class="row" [class.sub]="sub" (click)="toggle(toggleKey)">
        <span class="name">
          <button type="button" class="toggle" [attr.aria-expanded]="open().has(toggleKey)" (click)="$event.stopPropagation(); toggle(toggleKey)"
            [attr.aria-label]="(toggleKey === moves ? 'Movimientos de ' : 'Subcategorías de ') + label">
            <relay-icon name="chevron-right" class="caret" />
            <span class="dot" [style.--c]="color"><relay-icon [name]="row.icon || 'shapes'" /></span>
            <strong>{{ label }}</strong>
          </button>
          @if (row.count !== undefined) {
            <button type="button" class="whole count" [attr.aria-expanded]="open().has(moves)" (click)="$event.stopPropagation(); toggle(moves)">{{ movementCount(row.count) }}</button>
          }
          @if (whole !== undefined) {
            <span class="whole privacy-sensitive" title="Total del hogar">de {{ money(whole) }}</span>
          }
        </span>
        <span class="meter" aria-hidden="true" [style.--c]="color"><span [style.width.%]="width(row.total, max)"></span></span>
        <span class="num share">{{ share(row.total) }}</span>
        <span class="num total privacy-sensitive">{{ money(row.total) }}</span>
      </div>
    </ng-template>
  `,
})
export class BreakdownHousehold {
  readonly data = input.required<HouseholdExpenses>();
  readonly currency = input.required<string>();
  readonly period = input.required<ReportPeriod>();

  readonly changed = output<void>();
  protected readonly open = signal(new Set<string>());
  protected readonly movementCount = movementsLabel;
  protected readonly number = Number;
  protected readonly max = computed(() => Math.max(0, ...this.data().categories.map((row) => Number(row.total))));

  protected toggle(key: string): void {
    const next = new Set(this.open());
    if (!next.delete(key)) next.add(key);
    this.open.set(next);
  }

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

  protected width(value: string, max: number): number {
    return max > 0 ? Math.max(0, Math.min(100, (Number(value) / max) * 100)) : 0;
  }
}
