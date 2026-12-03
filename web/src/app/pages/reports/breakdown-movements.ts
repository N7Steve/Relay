import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { formatMoney, minorUnits, shortDate } from '../../core/format';
import type { ReportPeriod } from '../../core/reports';
import { type Transaction, Transactions } from '../../core/transactions';
import { Icon } from '../../shared/icon';
import { TransactionDrawer } from '../../shared/transaction-drawer';
import type { DrawerResult } from '../../shared/transaction-drawer-model';
import { type BreakdownMovement, type BreakdownMovements, type BreakdownRowRef, BreakdownApi } from './breakdown-api';
import { Session } from '../../core/session';

/**
 * The movements behind one row of the transactions breakdown, listed inline
 * when its "N movimientos" is pressed (the classic report links to the
 * filtered transactions instead). A transaction opens in the drawer; a trade
 * links to its account.
 */
@Component({
  selector: 'relay-breakdown-movements',
  imports: [Icon, NgTemplateOutlet, RouterLink, TransactionDrawer],
  styles: `
    :host { display: block; padding: 6px 16px 16px 56px; }
    ul { display: flex; flex-direction: column; margin: 0; padding: 4px 0 4px 16px; border-left: 2px solid var(--border-secondary); list-style: none; }
    li + li { border-top: 1px solid var(--border-secondary); }
    .item { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; align-items: center; gap: 14px; width: 100%; min-height: 54px; padding: 10px 10px;
      border: 0; border-radius: 8px; font: inherit; text-align: left; color: inherit; background: none; text-decoration: none; cursor: pointer; }
    .item:hover { background-color: var(--color-surface-hover, var(--color-surface-inset)); }
    .avatar { display: grid; place-items: center; width: 30px; height: 30px; overflow: hidden; border-radius: 999px; font-size: 12px;
      font-weight: var(--font-weight-semibold); color: var(--c); background-color: color-mix(in oklab, var(--c) 14%, transparent); }
    .avatar img { width: 100%; height: 100%; object-fit: cover; background-color: var(--color-white, #fff); }
    .text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .text strong { overflow: hidden; font-size: 14px; font-weight: var(--font-weight-medium); text-overflow: ellipsis; white-space: nowrap; }
    .text small { overflow: hidden; font-size: 12.5px; color: var(--text-secondary); text-overflow: ellipsis; white-space: nowrap; }
    .text small relay-icon { vertical-align: -2px; }
    .amount { font-size: 14px; font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .note { margin: 10px 0 0; font-size: 12.5px; color: var(--text-subdued); }
    .skeleton-row { margin: 8px 0; }
    @media (max-width: 640px) { :host { padding: 4px 8px 12px 16px; } .item { gap: 10px; padding: 8px 6px; } }
  `,
  template: `
    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    } @else if (data(); as d) {
      <ul [attr.aria-label]="'Movimientos de ' + label()">
        @for (item of d.entries; track item.entry_id) {
          <li>
            @if (item.transaction_id) {
              <button type="button" class="item" [disabled]="opening() === item.entry_id" (click)="open(item)">
                <ng-container *ngTemplateOutlet="row; context: { $implicit: item }" />
              </button>
            } @else {
              <a class="item" [routerLink]="['/accounts', item.account.id]">
                <ng-container *ngTemplateOutlet="row; context: { $implicit: item }" />
              </a>
            }
          </li>
        } @empty {
          <li class="note">Sin movimientos.</li>
        }
      </ul>
      @if (d.truncated) {
        <p class="note">Se muestran los {{ d.entries.length }} más recientes de {{ d.count }}.</p>
      }
    } @else {
      @for (row of skeleton(); track row) {<p class="skeleton skeleton-row"></p>}
    }

    <ng-template #row let-item>
      <span class="avatar" [style.--c]="item.category?.color || 'var(--color-gray-400)'" aria-hidden="true">
        @if (item.merchant?.logo_url; as logo) {
          <img [src]="logo" alt="" width="30" height="30" loading="lazy" />
        } @else {
          {{ initial(item.merchant?.name || item.name) }}
        }
      </span>
      <span class="text">
        <strong>{{ item.name }}</strong>
        <small>{{ date(item.date) }}@if (item.merchant && item.merchant.name !== item.name) { · {{ item.merchant.name }}} · {{ item.account.name }}@if (item.category && showCategory()) { · {{ item.category.name }}}
          @if (item.shared_expense && sharedExpenses()) { · <relay-icon name="users" title="Gasto compartido" />}</small>
      </span>
      <span class="amount privacy-sensitive" [style.color]="tone()">{{ amount(item.amount, currency()) }}</span>
    </ng-template>

    @if (editing(); as transaction) {
      <relay-transaction-drawer [transaction]="transaction" (changed)="onChanged($event)" (closed)="onClosed()" />
    }
  `,
})
export class BreakdownMovementsList {
  private readonly api = inject(BreakdownApi);
  protected readonly sharedExpenses = inject(Session).sharedExpenses;
  private readonly transactions = inject(Transactions);

  readonly period = input.required<ReportPeriod>();
  readonly row = input.required<BreakdownRowRef>();
  readonly adjust = input(false);
  /** Name of the row, for the list's accessible label. */
  readonly label = input('');
  /** Expected number of movements, to size the placeholder. */
  readonly expected = input(3);
  /** Amount colour of the section. */
  readonly tone = input<string | null>(null);
  /** Show each movement's category (rows that gather several subcategories). */
  readonly showCategory = input(false);
  /** A movement was edited or deleted: the breakdown's figures are stale. */
  readonly changed = output<void>();

  protected readonly data = signal<BreakdownMovements | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly editing = signal<Transaction | null>(null);
  protected readonly opening = signal<string | null>(null);
  private generation = 0;
  private dirty = false;

  constructor() {
    effect(() => {
      const period = this.period();
      const row = this.row();
      const adjust = this.adjust();
      untracked(() => void this.load(period, row, adjust));
    });
  }

  protected skeleton(): number[] {
    return Array.from({ length: Math.min(6, Math.max(1, this.expected())) }, (_, index) => index);
  }

  private async load(period: ReportPeriod, row: BreakdownRowRef, adjust: boolean): Promise<void> {
    const generation = ++this.generation;
    this.error.set(null);
    try {
      const data = await this.api.movements(period, row, adjust);
      if (generation === this.generation) this.data.set(data);
    } catch (err) {
      if (generation === this.generation) this.error.set(errorMessage(err));
    }
  }

  protected async open(item: BreakdownMovement): Promise<void> {
    if (!item.transaction_id) return;
    this.opening.set(item.entry_id);
    try {
      this.editing.set(await this.transactions.get(item.transaction_id));
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.opening.set(null);
    }
  }

  /** Figures refresh once the drawer closes, so reloading never tears it down mid-edit. */
  protected onChanged(_result: DrawerResult): void {
    this.dirty = true;
  }

  protected onClosed(): void {
    this.editing.set(null);
    if (this.dirty) {
      this.dirty = false;
      this.changed.emit();
    }
  }

  protected currency(): string {
    return this.data()?.currency ?? 'EUR';
  }

  protected amount(value: string, currency: string): string {
    return formatMoney(Math.round(Number(value) * minorUnits(currency)), currency);
  }

  protected date(value: string): string {
    return shortDate(value);
  }

  protected initial(name: string): string {
    return name.trim().charAt(0).toUpperCase() || '?';
  }
}
