import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { formatMoney, isoDate, minorUnits } from '../core/format';
import { type Budget, type BudgetAllocation, Planning, monthStart, toCents } from '../core/planning';
import { Session } from '../core/session';
import { Icon } from '../shared/icon';
import { MonthSwitcher } from '../shared/month-switcher';
import { normalizeAmount } from '../shared/transaction-editor';

/** Share of a limit already used, clamped for progress bars. */
export function usage(actual: number, limit: number): { percent: number; over: boolean } {
  if (limit <= 0) return { percent: actual > 0 ? 100 : 0, over: actual > 0 };
  return { percent: Math.min(100, Math.round((actual / limit) * 100)), over: actual > limit };
}

@Component({
  selector: 'relay-budgets',
  imports: [FormsModule, Icon, MonthSwitcher],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Planificación mensual</p>
        <h1>Presupuestos</h1>
      </div>
      <a class="button button--secondary" [href]="classic">Abrir en Relay clásico <relay-icon name="external" /></a>
    </header>

    <div class="toolbar">
      <relay-month-switcher [month]="month()" (monthChange)="month.set($event)" />
      @if (monthBudgets().length > 1) {
        <div class="segmented segmented--small" role="radiogroup" aria-label="Presupuesto">
          @for (item of monthBudgets(); track item.id) {
            <button type="button" role="radio" [attr.aria-checked]="item.id === budget()?.id"
              [class.active]="item.id === budget()?.id" (click)="select(item.id)">{{ owner(item) }}</button>
          }
        </div>
      }
    </div>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    @if (loading() && !budget()) {
      <p class="skeleton chart-skeleton">&nbsp;</p>
    } @else if (budget(); as current) {
      <section class="card">
        <div class="budget-summary">
          <div>
            <p class="label">Gastado</p>
            <p class="hero-value hero-value--sm">{{ money(current.actual_spending, current.currency) }}</p>
            <p class="muted">de {{ money(current.budgeted_spending, current.currency) }} presupuestados</p>
          </div>
          <div class="budget-figures">
            <div>
              <p class="label">Disponible</p>
              <p class="figure" [class.figure--debt]="cents(current.available_to_spend, current.currency) < 0">
                {{ money(current.available_to_spend, current.currency) }}
              </p>
            </div>
            <div>
              <p class="label">Ingresos</p>
              <p class="figure figure--positive">{{ money(current.actual_income, current.currency) }}</p>
              <p class="muted small">previstos {{ money(current.expected_income, current.currency) }}</p>
            </div>
            <div>
              <p class="label">Sin asignar</p>
              <p class="figure">{{ money(current.available_to_allocate, current.currency) }}</p>
            </div>
          </div>
        </div>
        <div class="progress" [class.progress--over]="total().over" role="progressbar"
          [attr.aria-valuenow]="total().percent" aria-valuemin="0" aria-valuemax="100">
          <span [style.width.%]="total().percent"></span>
        </div>
      </section>

      <section class="card">
        <header class="card-header">
          <h2>Categorías</h2>
          @if (current.editable) {
            <span class="muted small">Pulsa una cantidad para cambiarla</span>
          }
        </header>
        <div class="allocations">
          @for (allocation of sortedAllocations(); track allocation.id) {
            @let used = use(allocation);
            <div class="allocation">
              <div class="allocation-head">
                <strong>{{ allocation.name }}</strong>
                <span class="allocation-amounts">
                  <span [class.amount--debt]="used.over">{{ money(allocation.actual, allocation.currency) }}</span>
                  <span class="muted">/</span>
                  @if (editing() === allocation.id) {
                    <form class="inline-edit" (ngSubmit)="saveAllocation(allocation)">
                      <input name="amount" inputmode="decimal" [(ngModel)]="draft" aria-label="Importe presupuestado" />
                      <button type="submit" class="button button--primary button--small" [disabled]="saving()">OK</button>
                      <button type="button" class="button button--secondary button--small" (click)="editing.set(null)">×</button>
                    </form>
                  } @else if (current.editable) {
                    <button type="button" class="link-button" (click)="edit(allocation)">
                      {{ money(allocation.allocated, allocation.currency) }}
                    </button>
                  } @else {
                    <span>{{ money(allocation.allocated, allocation.currency) }}</span>
                  }
                </span>
              </div>
              <div class="progress progress--thin" [class.progress--over]="used.over">
                <span [style.width.%]="used.percent"></span>
              </div>
              @if (cents(allocation.rolled_over, allocation.currency) !== 0) {
                <p class="muted small">Arrastrado del mes anterior: {{ money(allocation.rolled_over, allocation.currency) }}</p>
              }
            </div>
          } @empty {
            <p class="muted">Este presupuesto todavía no tiene categorías asignadas.</p>
          }
        </div>
      </section>
    } @else if (!loading()) {
      <section class="card empty-state">
        <span class="empty-icon"><relay-icon name="budget" /></span>
        <h2>No hay presupuesto para este mes</h2>
        <p class="muted">Créalo para repartir lo que esperas gastar entre tus categorías.</p>
        <button type="button" class="button button--primary" [disabled]="saving()" (click)="create()">Crear presupuesto</button>
      </section>
    }
  `,
})
export class BudgetsPage {
  private readonly planning = inject(Planning);
  private readonly session = inject(Session);
  protected readonly month = signal(monthStart(new Date()));
  private readonly budgets = signal<Budget[]>([]);
  private readonly listed = signal(false);
  private readonly selectedId = signal<string | null>(null);
  protected readonly budget = signal<Budget | null>(null);
  protected readonly allocations = signal<BudgetAllocation[]>([]);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editing = signal<string | null>(null);
  protected draft = '';

  protected readonly monthBudgets = computed(() => {
    // Families can start the month on another day: match the start month.
    const month = isoDate(this.month()).slice(0, 7);
    return this.budgets().filter((budget) => budget.start_date.startsWith(month));
  });
  protected readonly classic = classicUrl('/budgets');
  protected readonly sortedAllocations = computed(() =>
    [...this.allocations()].sort((a, b) => Number(b.actual) - Number(a.actual) || a.name.localeCompare(b.name)),
  );
  protected readonly total = computed(() => {
    const budget = this.budget();
    if (!budget) return { percent: 0, over: false };
    return usage(Number(budget.actual_spending), Number(budget.budgeted_spending ?? 0));
  });

  constructor() {
    void this.loadList();
    effect(() => {
      const budgets = this.monthBudgets();
      const selected = this.selectedId();
      if (!this.listed()) return;
      untracked(() => {
        const choice = budgets.find((budget) => budget.id === selected) ?? this.preferred(budgets);
        void this.loadBudget(choice ?? null);
      });
    });
  }

  protected owner(budget: Budget): string {
    if (!budget.owner_id) return 'Hogar';
    return budget.owner_id === this.session.user()?.id ? 'Personal' : 'Compartido';
  }

  protected money(value: string | null, currency: string): string {
    return formatMoney(this.cents(value, currency), currency);
  }

  protected cents(value: string | null, currency: string): number {
    return toCents(value, minorUnits(currency));
  }

  protected use(allocation: BudgetAllocation): { percent: number; over: boolean } {
    return usage(Number(allocation.actual), Number(allocation.allocated));
  }

  protected select(id: string): void {
    this.selectedId.set(id);
  }

  protected edit(allocation: BudgetAllocation): void {
    this.draft = Number(allocation.allocated).toFixed(2).replace('.', ',');
    this.editing.set(allocation.id);
  }

  protected async saveAllocation(allocation: BudgetAllocation): Promise<void> {
    const budget = this.budget();
    if (!budget) return;
    await this.run(async () => {
      await this.planning.updateAllocation(budget.id, allocation.id, normalizeAmount(this.draft));
      this.editing.set(null);
      await this.loadBudget(budget);
    });
  }

  protected async create(): Promise<void> {
    await this.run(async () => {
      const created = await this.planning.createBudget(this.month());
      this.budgets.update((budgets) => [...budgets.filter((budget) => budget.id !== created.id), created]);
      this.selectedId.set(created.id);
    });
  }

  private preferred(budgets: Budget[]): Budget | undefined {
    const me = this.session.user()?.id;
    return budgets.find((budget) => budget.owner_id === me) ?? budgets[0];
  }

  private async loadList(): Promise<void> {
    try {
      this.budgets.set(await this.planning.budgets());
      this.listed.set(true);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.loading.set(false);
    }
  }

  private requested = 0;

  private async loadBudget(budget: Budget | null): Promise<void> {
    const request = ++this.requested;
    this.editing.set(null);
    if (!budget) {
      this.budget.set(null);
      this.allocations.set([]);
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    try {
      const [fresh, allocations] = await Promise.all([
        this.planning.budget(budget.id),
        this.planning.allocations(budget.id),
      ]);
      if (request !== this.requested) return;
      this.budget.set(fresh);
      this.allocations.set(allocations);
    } catch (err) {
      if (request === this.requested) this.error.set(errorMessage(err));
    } finally {
      if (request === this.requested) this.loading.set(false);
    }
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
