import { Component, computed, inject, input, signal } from '@angular/core';
import { type Schedule, annualTotals, planningBreakdown } from '../../core/agenda';
import { formatMoney } from '../../core/format';
import type { Agenda } from '../../core/planning';
import { Transactions } from '../../core/transactions';
import { Icon } from '../../shared/icon';
import { decimalMoney, totalsText } from './presentation';

/** Active recurring expenses by category, as their monthly and yearly cost. */
@Component({
  selector: 'relay-agenda-planning',
  imports: [Icon],
  template: `
    <section class="card ag-planning" aria-labelledby="ag-planning-title">
      <header class="ag-planning-header">
        <div>
          <h2 id="ag-planning-title">Planificación recurrente</h2>
          <p class="muted small">Gastos activos y recurrentes, llevados a su coste mensual y anual sin mezclar monedas.</p>
        </div>
        <div class="ag-planning-figures">
          <div>
            <p class="label">Al mes</p>
            @if (agenda()) {
              <p class="ag-metric-value privacy-sensitive">{{ totalsText(agenda()?.recurring_monthly_expenses) }}</p>
            } @else {
              <p class="ag-metric-value skeleton ag-skeleton-figure">&nbsp;</p>
            }
          </div>
          <div>
            <p class="label">Al año</p>
            @if (agenda()) {
              <p class="ag-metric-value privacy-sensitive">{{ annualText() }}</p>
            } @else {
              <p class="ag-metric-value skeleton ag-skeleton-figure">&nbsp;</p>
            }
          </div>
        </div>
      </header>
      @if (breakdown().length) {
        <ul class="ag-breakdown">
          @for (row of visibleBreakdown(); track row.categoryId + row.currency) {
            <li>
              <span class="ag-cat-icon" [style.--tone]="categoryColor(row.categoryId)"><relay-icon [name]="categoryIcon(row.categoryId)" /></span>
              <span class="ag-cat-name">
                <span class="truncate">{{ categoryName(row.categoryId) }}</span>
                <span class="ag-cat-bar" aria-hidden="true"><span [style.width.%]="share(row.annual, row.currency)" [style.--tone]="categoryColor(row.categoryId)"></span></span>
              </span>
              <span class="ag-cat-amount">
                <strong class="privacy-sensitive">{{ row.estimated ? '≈' : '' }}{{ decimalMoney(row.monthly, row.currency) }}<small class="muted">/mes</small></strong>
                <small class="muted privacy-sensitive">{{ row.estimated ? '≈' : '' }}{{ decimalMoney(row.annual, row.currency) }}/año</small>
              </span>
            </li>
          }
        </ul>
        @if (breakdown().length > breakdownLimit) {
          <button type="button" class="link-button ag-more-button" (click)="breakdownOpen.set(!breakdownOpen())">
            {{ breakdownOpen() ? 'Mostrar menos' : 'Ver las ' + breakdown().length + ' categorías' }}
          </button>
        }
        @if (hasEstimates()) {
          <p class="muted small">≈ Los totales incluyen importes marcados como estimados.</p>
        }
      } @else if (loaded()) {
        <p class="muted small">No hay gastos recurrentes activos.</p>
      } @else {
        @for (row of [1, 2, 3]; track row) {
          <p class="skeleton ag-skeleton-line">&nbsp;</p>
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    h2 { margin: 0; font-size: 16px; font-weight: var(--font-weight-semibold); }
    .ag-planning { gap: 14px; }
    .ag-planning-header { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 16px; }
    .ag-planning-header p { margin-top: 2px; }
    .ag-planning-figures { display: flex; gap: 32px; }
    .ag-metric-value { font-size: 20px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
    .ag-breakdown { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 32px; margin: 0; padding: 0; list-style: none; }
    .ag-breakdown li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--divider); }
    .ag-cat-icon { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 999px; color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
    .ag-cat-icon .icon { width: 15px; height: 15px; }
    .ag-cat-name { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: 14px; }
    .ag-cat-bar { display: block; height: 5px; border-radius: 999px; overflow: hidden; background-color: var(--color-surface-inset); }
    .ag-cat-bar span { display: block; height: 100%; border-radius: inherit; background-color: var(--tone); }
    .ag-cat-amount { display: flex; flex-direction: column; align-items: flex-end; text-align: right; }
    .ag-cat-amount strong { font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .ag-cat-amount small { font-size: 12px; }
    .ag-more-button { align-self: flex-start; }
    .ag-skeleton-line { height: 40px; margin: 0; }
    .ag-skeleton-figure { width: 8rem; height: 26px; }
    @media (max-width: 1100px) {
      .ag-breakdown { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 760px) {
      .ag-planning-figures { gap: 20px; }
    }
  `,
})
export class AgendaPlanning {
  readonly agenda = input.required<Agenda | null>();
  readonly schedules = input.required<Schedule[]>();
  /** The series list arrived: an empty breakdown is really empty. */
  readonly loaded = input.required<boolean>();
  private readonly tx = inject(Transactions);
  protected readonly breakdownLimit = 6;
  protected readonly breakdownOpen = signal(false);
  protected readonly totalsText = totalsText;
  protected readonly decimalMoney = decimalMoney;

  protected readonly breakdown = computed(() => planningBreakdown(this.schedules()));
  protected readonly visibleBreakdown = computed(() =>
    this.breakdownOpen() ? this.breakdown() : this.breakdown().slice(0, this.breakdownLimit),
  );
  private readonly breakdownMax = computed(() => {
    const max = new Map<string, number>();
    for (const row of this.breakdown()) max.set(row.currency, Math.max(max.get(row.currency) ?? 0, row.annual));
    return max;
  });
  protected readonly hasEstimates = computed(() => this.breakdown().some((row) => row.estimated));
  protected readonly annualText = computed(() => {
    const server = this.agenda()?.recurring_annual_expenses;
    if (server) return totalsText(server);
    const totals = annualTotals(this.breakdown());
    if (!totals.length) return this.agenda() ? formatMoney(0, this.agenda()!.remaining_expenses[0]?.currency ?? 'EUR') : '—';
    return totals.map((total) => decimalMoney(total.amount, total.currency)).join(' + ');
  });

  protected categoryName(id: string | null): string {
    return this.tx.categories().find((category) => category.id === id)?.name ?? 'Sin categoría';
  }

  protected categoryColor(id: string | null): string {
    return this.tx.categories().find((category) => category.id === id)?.color || 'var(--text-subdued)';
  }

  protected categoryIcon(id: string | null): string {
    return this.tx.categories().find((category) => category.id === id)?.icon || 'shapes';
  }

  protected share(annual: number, currency: string): number {
    const max = this.breakdownMax().get(currency) ?? 0;
    return max > 0 ? Math.max(2, (annual / max) * 100) : 0;
  }
}
