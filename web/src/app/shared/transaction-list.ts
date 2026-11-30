import {
  Component,
  type ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { dayLabel, formatMoney, isoDate } from '../core/format';
import {
  type Transaction,
  type TransactionQuery,
  Transactions,
  categoryOptions,
  groupByDay,
} from '../core/transactions';
import { Icon } from './icon';
import { type EditorResult, TransactionEditor } from './transaction-editor';

export type Period = '30d' | 'month' | '90d' | 'year' | 'all';

export const PERIODS: { value: Period; label: string }[] = [
  { value: '30d', label: 'Últimos 30 días' },
  { value: 'month', label: 'Este mes' },
  { value: '90d', label: 'Últimos 90 días' },
  { value: 'year', label: 'Este año' },
  { value: 'all', label: 'Todo' },
];

export function periodStart(period: Period, today = new Date()): string | undefined {
  const day = (offset: number) => isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset));
  switch (period) {
    case '30d':
      return day(29);
    case '90d':
      return day(89);
    case 'month':
      return isoDate(new Date(today.getFullYear(), today.getMonth(), 1));
    case 'year':
      return isoDate(new Date(today.getFullYear(), 0, 1));
    default:
      return undefined;
  }
}

/** Searchable, filterable transaction list grouped by day, with infinite scroll. */
@Component({
  selector: 'relay-transaction-list',
  imports: [FormsModule, Icon, TransactionEditor],
  template: `
    <div class="toolbar">
      <label class="search">
        <relay-icon name="search" />
        <input
          type="search"
          placeholder="Buscar por descripción, comercio o notas"
          aria-label="Buscar transacciones"
          [ngModel]="searchInput()"
          (ngModelChange)="onSearch($event)"
        />
      </label>
      <select aria-label="Periodo" [ngModel]="period()" (ngModelChange)="period.set($event)">
        @for (option of periods; track option.value) {
          <option [value]="option.value">{{ option.label }}</option>
        }
      </select>
      <select aria-label="Categoría" [ngModel]="categoryId()" (ngModelChange)="categoryId.set($event)">
        <option value="">Todas las categorías</option>
        @for (option of categories(); track option.category.id) {
          <option [value]="option.category.id">{{ option.depth ? '— ' : '' }}{{ option.category.name }}</option>
        }
      </select>
      <div class="segmented segmented--small" role="radiogroup" aria-label="Tipo">
        @for (option of types; track option.value) {
          <button
            type="button"
            role="radio"
            [attr.aria-checked]="type() === option.value"
            [class.active]="type() === option.value"
            (click)="type.set(option.value)"
          >
            {{ option.label }}
          </button>
        }
      </div>
      <button type="button" class="button button--primary toolbar-action" (click)="editing.set('new')">
        <relay-icon name="plus" />Nueva
      </button>
    </div>

    <section class="card card--flush">
      <header class="list-summary">
        <span>{{ countLabel() }}</span>
        @if (loading() && items().length) {
          <relay-icon name="refresh" class="spin" />
        }
      </header>

      @if (error(); as message) {
        <p class="alert alert--error" role="alert">
          {{ message }}
          <button type="button" class="link" (click)="reload()">Reintentar</button>
        </p>
      }

      @for (group of groups(); track group.date) {
        <div class="day">
          <h3 class="day-header">
            <span>{{ label(group.date) }}</span>
            @for (total of group.totals; track total.currency) {
              <span class="day-total">{{ money(total.cents, total.currency) }}</span>
            }
          </h3>
          @for (transaction of group.transactions; track transaction.id) {
            <button type="button" class="tx-row" (click)="editing.set(transaction)">
              @if (transaction.merchant?.logo_url; as logo) {
                <img class="tx-icon" [src]="logo" alt="" loading="lazy" width="32" height="32" />
              } @else {
                <span class="tx-icon" [style.--tone]="transaction.category?.color || null" aria-hidden="true">
                  {{ (transaction.category?.name || transaction.name).charAt(0).toUpperCase() }}
                </span>
              }
              <span class="tx-main">
                <strong>{{ transaction.name }}</strong>
                <small>
                  @if (transaction.transfer) {
                    Transferencia{{ transaction.transfer.other_account ? ' · ' + transaction.transfer.other_account.name : '' }}
                  } @else {
                    {{ transaction.category?.name || 'Sin categoría' }}
                  }
                  @if (showAccount()) {
                    · {{ transaction.account.name }}
                  }
                  @for (tag of transaction.tags; track tag.id) {
                    <span class="tag" [style.--chip]="tag.color">{{ tag.name }}</span>
                  }
                </small>
              </span>
              <span
                class="amount"
                [class.amount--income]="transaction.signed_amount_cents > 0"
                [class.amount--muted]="transaction.transfer || transaction.excluded"
              >
                {{ money(transaction.signed_amount_cents, transaction.currency) }}
              </span>
            </button>
          }
        </div>
      } @empty {
        @if (loading()) {
          @for (row of [1, 2, 3, 4, 5, 6]; track row) {
            <p class="skeleton skeleton-row">&nbsp;</p>
          }
        } @else if (!error()) {
          <p class="empty-list muted">No hay transacciones con estos filtros.</p>
        }
      }

      <div #sentinel class="sentinel" aria-hidden="true"></div>
    </section>

    @if (editing(); as current) {
      <relay-transaction-editor
        [transaction]="current === 'new' ? null : current"
        [defaultAccountId]="accountId()"
        (done)="onEditorDone($event)"
      />
    }
  `,
})
export class TransactionList {
  private readonly tx = inject(Transactions);
  private readonly finance = inject(Finance);
  /** Limit the list to one account. */
  readonly accountId = input<string | undefined>();
  readonly showAccount = computed(() => !this.accountId());

  protected readonly periods = PERIODS;
  protected readonly types: { value: '' | 'expense' | 'income'; label: string }[] = [
    { value: '', label: 'Todo' },
    { value: 'expense', label: 'Gastos' },
    { value: 'income', label: 'Ingresos' },
  ];
  protected readonly searchInput = signal('');
  private readonly search = signal('');
  protected readonly period = signal<Period>('90d');
  protected readonly categoryId = signal('');
  protected readonly type = signal<'' | 'expense' | 'income'>('');
  protected readonly categories = computed(() => categoryOptions(this.tx.categories()));

  protected readonly items = signal<Transaction[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly page = signal(0);
  private readonly totalPages = signal(1);
  protected readonly totalCount = signal(0);
  protected readonly editing = signal<Transaction | 'new' | null>(null);
  protected readonly groups = computed(() => groupByDay(this.items()));
  protected readonly label = (date: string) => dayLabel(date);
  protected readonly money = (cents: number, currency: string) => formatMoney(cents, currency, { sign: true });
  protected readonly countLabel = computed(() => {
    const count = this.totalCount();
    if (this.loading() && !this.items().length) return 'Cargando…';
    return count === 1 ? '1 transacción' : `${count.toLocaleString('es-ES')} transacciones`;
  });

  private readonly query = computed<TransactionQuery>(() => ({
    accountId: this.accountId(),
    search: this.search(),
    type: this.type(),
    categoryId: this.categoryId() || undefined,
    startDate: periodStart(this.period()),
  }));

  private readonly sentinel = viewChild.required<ElementRef<HTMLElement>>('sentinel');
  private generation = 0;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
    // Any filter change starts over from the first page.
    effect(() => {
      this.query();
      untracked(() => this.reload());
    });
    effect((onCleanup) => {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) void this.loadMore();
        },
        { rootMargin: '600px' },
      );
      observer.observe(this.sentinel().nativeElement);
      onCleanup(() => observer.disconnect());
    });
  }

  protected onSearch(value: string): void {
    this.searchInput.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.search.set(value.trim()), 250);
  }

  protected reload(): void {
    this.generation++;
    this.items.set([]);
    this.page.set(0);
    this.totalPages.set(1);
    this.loading.set(false);
    void this.loadMore();
  }

  private async loadMore(): Promise<void> {
    if (this.loading() || this.page() >= this.totalPages()) return;
    const generation = this.generation;
    this.loading.set(true);
    this.error.set(null);
    try {
      const result = await this.tx.list(this.query(), this.page() + 1);
      if (generation !== this.generation) return;
      this.items.update((items) => [...items, ...result.items]);
      this.page.set(result.page);
      this.totalPages.set(result.totalPages);
      this.totalCount.set(result.totalCount);
      // The observer only fires on changes: keep filling a short page.
      requestAnimationFrame(() => {
        if (this.sentinel().nativeElement.getBoundingClientRect().top < window.innerHeight + 600) {
          void this.loadMore();
        }
      });
    } catch (err) {
      if (generation === this.generation) this.error.set(errorMessage(err));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  protected onEditorDone(result: EditorResult): void {
    this.editing.set(null);
    switch (result.kind) {
      case 'saved':
        this.items.update((items) =>
          items.map((item) => (item.id === result.transaction.id ? result.transaction : item)),
        );
        break;
      case 'deleted':
        this.items.update((items) => items.filter((item) => item.id !== result.id));
        this.totalCount.update((count) => Math.max(0, count - 1));
        break;
      case 'created':
        this.reload();
        break;
      default:
        return;
    }
    // Balances are recalculated in the background; refresh the overview.
    void this.finance.refresh();
  }
}
