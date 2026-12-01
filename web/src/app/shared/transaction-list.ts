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
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, type Params, Router } from '@angular/router';
import { Api, type QueryParams, errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { formatMoney, isoDate } from '../core/format';
import { fetchAllTransactions, saveFile, transactionsCsv } from '../core/transaction-csv';
import {
  type TransactionFilters,
  activeFilterCount,
  emptyFilters,
  filtersFromParams,
  filtersToParams,
  filtersToQuery,
  sameFilters,
} from '../core/transaction-filters';
import { type Transaction, Transactions, groupByDay } from '../core/transactions';
import { Icon } from './icon';
import { CategoryPicker } from './category-picker';
import { CategoryPill, TagPill, TransactionAvatar } from './pills';
import { type DrawerResult, TransactionDrawer } from './transaction-drawer';
import { TransactionFiltersBar } from './transaction-filters';

const dayFormat = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

interface BalancePage {
  balances: { date: string; end_balance_cents: number; currency: string }[];
  pagination: { total_pages: number };
}

/**
 * Activity feed in the classic layout: search and filters, a column header,
 * then one inset block per day with its rows. In an account it shows each
 * day's closing balance; across accounts, the day's net movement.
 */
@Component({
  selector: 'relay-transaction-list',
  styles: `
    .feed-actions { display: flex; gap: 8px; }
    .feed-filters { margin-bottom: 16px; }
    @media (max-width: 560px) { .feed-action-label { display: none; } }
  `,
  imports: [Icon, CategoryPicker, CategoryPill, TagPill, TransactionAvatar, TransactionDrawer, TransactionFiltersBar],
  template: `
    <section class="card feed">
      <header class="feed-header">
        <h2>{{ heading() }}</h2>
        <div class="feed-actions">
          <button type="button" class="button button--outline" [disabled]="exporting() !== null || !totalCount()"
            title="Descarga en CSV los movimientos que muestra la lista, con sus filtros" (click)="exportCsv()">
            <relay-icon [name]="exporting() !== null ? 'loader-circle' : 'download'" [class.spin]="exporting() !== null" />
            <span class="feed-action-label">{{ exporting() ?? 'Exportar' }}</span>
          </button>
          <button type="button" class="button button--secondary" (click)="editing.set('new')">
            <relay-icon name="plus" />Nueva
          </button>
        </div>
      </header>

      <relay-transaction-filters class="feed-filters" [(filters)]="filters" [hideAccounts]="!!accountId()" [summary]="summary()" />

      <div class="feed-columns">
        <span class="col-name">Fecha</span>
        <span class="col-tags">Etiquetas</span>
        <span class="col-category">Categoría</span>
        <span class="col-amount">Cantidad</span>
      </div>

      @if (error(); as message) {
        <p class="alert alert--error" role="alert">
          {{ message }} <button type="button" class="link-button" (click)="reload()">Reintentar</button>
        </p>
      }

      <div class="feed-days">
        @for (group of groups(); track group.date) {
          <div class="feed-day">
            <div class="feed-day-summary">
              <span>{{ dayLabel(group.date) }} · {{ group.transactions.length }}</span>
              @if (accountId()) {
                @if (dayBalances().get(group.date); as balance) {
                  <span class="privacy-sensitive" title="Saldo al final del día">{{ money(balance.cents, balance.currency) }}</span>
                }
              } @else {
                <span class="feed-day-totals">
                  @for (total of group.totals; track total.currency) {
                    <span class="privacy-sensitive" [class.amount--income]="total.cents > 0">{{ signed(total.cents, total.currency) }}</span>
                  }
                </span>
              }
            </div>
            <div class="feed-rows">
              @for (transaction of group.transactions; track transaction.id) {
                <div role="button" tabindex="0" class="feed-row"
                  [class.feed-row--excluded]="transaction.excluded" [class.selected]="selectedId() === transaction.id"
                  (click)="editing.set(transaction)" (keydown.enter)="editing.set(transaction)"
                  (keydown.space)="$event.preventDefault(); editing.set(transaction)">
                  <span class="col-name feed-name">
                    <relay-transaction-avatar [transaction]="transaction" />
                    <span class="feed-text">
                      <span class="feed-title">
                        <span class="truncate">{{ transaction.name }}</span>
                        @if (transaction.shared_expense) {
                          <relay-icon name="users" class="tiny-icon" title="Gasto compartido" />
                        }
                      </span>
                      <span class="feed-subtitle">{{ subtitle(transaction) }}</span>
                    </span>
                  </span>
                  <span class="col-tags feed-tags">
                    @for (tag of transaction.tags.slice(0, 2); track tag.id) {
                      <button type="button" class="pill-button" [class.pill-button--active]="filters().tagIds.includes(tag.id)"
                        [title]="'Filtrar por ' + tag.name" (click)="$event.stopPropagation(); filterByTag(tag.id)"
                        (keydown.enter)="$event.stopPropagation()" (keydown.space)="$event.stopPropagation()">
                        <relay-tag-pill [tag]="tag" />
                      </button>
                    }
                    @if (transaction.tags.length > 2) {
                      <span class="pill-more">+{{ transaction.tags.length - 2 }}</span>
                    }
                  </span>
                  <span class="col-category">
                    @if (canCategorize(transaction)) {
                      <button #trigger type="button" class="pill-button pill-button--menu" [class.busy]="categorizing() === transaction.id"
                        [attr.aria-label]="'Cambiar categoría: ' + (transaction.category?.name ?? 'Sin categoría')"
                        [attr.aria-expanded]="picking()?.transaction?.id === transaction.id"
                        (click)="$event.stopPropagation(); openPicker(transaction, trigger)"
                        (keydown.enter)="$event.stopPropagation()" (keydown.space)="$event.stopPropagation()">
                        <relay-category-pill [category]="transaction.category" />
                        <relay-icon name="chevron-down" class="pill-caret" />
                      </button>
                    } @else {
                      <relay-category-pill [category]="transaction.category" [transfer]="!!transaction.transfer" [operation]="transaction.native_operation" />
                    }
                  </span>
                  <span class="col-amount amount privacy-sensitive"
                    [class.amount--income]="transaction.signed_amount_cents > 0"
                    [class.amount--expense]="transaction.signed_amount_cents < 0">
                    {{ signed(transaction.signed_amount_cents, transaction.currency) }}
                  </span>
                </div>
              }
            </div>
          </div>
        } @empty {
          @if (loading()) {
            @for (row of [1, 2, 3]; track row) {
              <div class="feed-day feed-day--skeleton"><p class="skeleton skeleton-row"></p><p class="skeleton skeleton-row"></p></div>
            }
          } @else if (!error()) {
            <p class="empty-list muted">No hay transacciones con estos filtros.</p>
          }
        }
      </div>
      @if (loading() && items().length) {
        <p class="feed-more muted"><relay-icon name="loader-circle" class="spin" />Cargando más…</p>
      }
      <div #sentinel class="sentinel" aria-hidden="true"></div>
    </section>

    @if (picking(); as pick) {
      <relay-category-picker [anchor]="pick.anchor" [selectedId]="pick.transaction.category?.id ?? null"
        (picked)="categorize(pick.transaction, $event)" (closed)="picking.set(null)" />
    }

    @if (editing(); as current) {
      <relay-transaction-drawer
        [transaction]="current === 'new' ? null : current"
        [defaultAccountId]="accountId()"
        (changed)="onChanged($event)"
        (closed)="editing.set(null)"
      />
    }
  `,
})
export class TransactionList {
  protected readonly tx = inject(Transactions);
  private readonly finance = inject(Finance);
  private readonly api = inject(Api);
  /** Limit the list to one account (account page). */
  readonly accountId = input<string | undefined>();
  readonly title = input<string | undefined>();
  /** Transactions page: the filters live in the URL (`?merchant=…&from=…`), so links can open a filtered list. */
  readonly syncUrl = input(false);

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly urlParams = toSignal(this.route.queryParams, { initialValue: {} as Params });
  protected readonly filters = signal<TransactionFilters>(emptyFilters());
  protected readonly picking = signal<{ transaction: Transaction; anchor: HTMLElement } | null>(null);
  protected readonly categorizing = signal<string | null>(null);
  /** Progress text while a CSV export runs. */
  protected readonly exporting = signal<string | null>(null);
  protected readonly heading = computed(() => this.title() ?? (this.accountId() ? 'Actividad' : 'Transacciones'));
  protected readonly summary = computed(() => {
    const filtered = activeFilterCount(this.filters()) > 0 || !!this.filters().search;
    if (!filtered || (this.loading() && !this.items().length)) return null;
    const count = this.totalCount();
    return `${count.toLocaleString('es-ES')} ${count === 1 ? 'movimiento' : 'movimientos'}`;
  });

  protected readonly items = signal<Transaction[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly page = signal(0);
  private readonly totalPages = signal(1);
  protected readonly totalCount = signal(0);
  protected readonly editing = signal<Transaction | 'new' | null>(null);
  protected readonly selectedId = computed(() => {
    const editing = this.editing();
    return editing && editing !== 'new' ? editing.id : null;
  });
  protected readonly groups = computed(() => groupByDay(this.items()));
  protected readonly dayBalances = signal(new Map<string, { cents: number; currency: string }>());
  private balancesFrom: string | null = null;

  private readonly query = computed<QueryParams>(
    () => filtersToQuery(this.filters(), this.tx.categories(), { accountId: this.accountId() }),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  private readonly sentinel = viewChild.required<ElementRef<HTMLElement>>('sentinel');
  private generation = 0;

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
    // Another account starts unfiltered.
    effect(() => {
      this.accountId();
      untracked(() => {
        if (!this.syncUrl()) this.filters.set(emptyFilters());
      });
    });
    // URL ⇄ filters on the transactions page.
    effect(() => {
      const params = this.urlParams();
      if (!this.syncUrl()) return;
      untracked(() => {
        const next = filtersFromParams(params);
        if (!sameFilters(next, this.filters())) this.filters.set(next);
      });
    });
    effect(() => {
      const filters = this.filters();
      if (!untracked(() => this.syncUrl())) return;
      untracked(() => {
        if (sameFilters(filters, filtersFromParams(this.route.snapshot.queryParams))) return;
        void this.router.navigate([], { relativeTo: this.route, queryParams: filtersToParams(filters), replaceUrl: true });
      });
    });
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

  protected dayLabel(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    return dayFormat.format(new Date(year, month - 1, day));
  }

  protected money(cents: number, currency: string): string {
    return formatMoney(cents, currency);
  }

  protected signed(cents: number, currency: string): string {
    return formatMoney(cents, currency, { sign: true });
  }

  /** Second line: the transfer route or the merchant, as in classic rows. */
  protected subtitle(transaction: Transaction): string {
    if (transaction.transfer) {
      const other = transaction.transfer.other_account?.name;
      const arrow = transaction.signed_amount_cents < 0 ? '→' : '←';
      return other ? `Transferencia • ${transaction.account.name} ${arrow} ${other}` : 'Transferencia';
    }
    if (transaction.native_operation === 'valuation') {
      return this.accountId() ? 'Ajuste de valor de la cartera' : `${transaction.account.name} • Ajuste de valor de la cartera`;
    }
    const parts = [transaction.merchant?.name, this.accountId() ? null : transaction.account.name].filter(Boolean);
    return parts.join(' • ') || (this.accountId() ? '' : transaction.account.name);
  }

  /** Clicking a tag in a row filters by it; clicking it again removes it. */
  protected filterByTag(id: string): void {
    this.filters.update((filters) => ({
      ...filters,
      tagIds: filters.tagIds.includes(id) ? filters.tagIds.filter((tag) => tag !== id) : [...filters.tagIds, id],
    }));
  }

  /** Every transaction the list matches (all pages), as a CSV file. */
  protected async exportCsv(): Promise<void> {
    this.exporting.set('Preparando…');
    this.error.set(null);
    try {
      const rows = await fetchAllTransactions(this.tx, this.query(), (loaded, total) =>
        this.exporting.set(`${loaded.toLocaleString('es-ES')} / ${total.toLocaleString('es-ES')}`),
      );
      const name = this.accountId() ? (this.finance.allAccounts().find((a) => a.id === this.accountId())?.name ?? 'cuenta') : 'movimientos';
      const slug = name.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
      saveFile(`relay-${slug}-${isoDate(new Date())}.csv`, transactionsCsv(rows, this.tx.categories()));
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.exporting.set(null);
    }
  }

  protected canCategorize(transaction: Transaction): boolean {
    return !transaction.transfer && transaction.editable_fields.includes('category_id');
  }

  protected openPicker(transaction: Transaction, anchor: HTMLElement): void {
    this.picking.set(this.picking()?.transaction.id === transaction.id ? null : { transaction, anchor });
  }

  /** Changes the category straight from the row, like the classic dropdown. */
  protected async categorize(transaction: Transaction, categoryId: string | null): Promise<void> {
    if ((transaction.category?.id ?? null) === categoryId) return;
    const category = this.tx.categories().find((item) => item.id === categoryId) ?? null;
    this.replace({
      ...transaction,
      category: category ? { id: category.id, name: category.name, color: category.color, icon: category.icon } : null,
    });
    this.categorizing.set(transaction.id);
    this.error.set(null);
    try {
      this.replace(await this.tx.update(transaction.id, { category_id: categoryId }));
    } catch (err) {
      this.replace(transaction);
      this.error.set(errorMessage(err));
    } finally {
      this.categorizing.set(null);
    }
  }

  private replace(transaction: Transaction): void {
    this.items.update((items) => items.map((item) => (item.id === transaction.id ? transaction : item)));
    const editing = this.editing();
    if (editing && editing !== 'new' && editing.id === transaction.id) this.editing.set(transaction);
  }

  protected reload(): void {
    this.generation++;
    this.items.set([]);
    this.page.set(0);
    this.totalPages.set(1);
    this.loading.set(false);
    this.dayBalances.set(new Map());
    this.balancesFrom = null;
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
      void this.loadDayBalances(generation);
      requestAnimationFrame(() => {
        if (this.sentinel().nativeElement.getBoundingClientRect().top < window.innerHeight + 600) void this.loadMore();
      });
    } catch (err) {
      if (generation === this.generation) this.error.set(errorMessage(err));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  /** Closing balance of each listed day (account pages only). */
  private async loadDayBalances(generation: number): Promise<void> {
    const accountId = this.accountId();
    const oldest = this.items().at(-1)?.date;
    if (!accountId || !oldest || (this.balancesFrom && this.balancesFrom <= oldest)) return;
    const until = this.balancesFrom;
    this.balancesFrom = oldest;
    const map = new Map(this.dayBalances());
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.get<BalancePage>('/balances', {
        account_id: accountId,
        start_date: oldest,
        end_date: until ?? undefined,
        page,
        per_page: 100,
      });
      for (const balance of result.balances) map.set(balance.date, { cents: balance.end_balance_cents, currency: balance.currency });
      if (page >= result.pagination.total_pages) break;
    }
    if (generation === this.generation) this.dayBalances.set(map);
  }

  protected onChanged(result: DrawerResult): void {
    switch (result.kind) {
      case 'saved':
        this.items.update((items) => items.map((item) => (item.id === result.transaction.id ? result.transaction : item)));
        break;
      case 'deleted':
        this.items.update((items) => items.filter((item) => item.id !== result.id));
        this.totalCount.update((count) => Math.max(0, count - 1));
        break;
      case 'created':
        this.reload();
        break;
    }
    // Balances are recalculated in the background; refresh the overview.
    void this.finance.refresh();
  }
}
