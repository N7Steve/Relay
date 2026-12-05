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
import { fetchBalances } from '../core/balances';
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
import { applyBulkAttributes, selectionState, toggleIds } from './bulk-actions';
import { BulkBar, type BulkResult } from './bulk-bar';
import { Icon } from './icon';
import { CategoryPicker } from './category-picker';
import { CategoryPill, TagPill, TransactionAvatar, operationOf } from './pills';
import { TransactionDrawer } from './transaction-drawer';
import type { DrawerResult } from './transaction-drawer-model';
import { TransactionFiltersBar } from './transaction-filters';
import { Session } from '../core/session';
import { PortfolioValueDialog } from '../pages/investments/value-dialog';

const dayFormat = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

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
    .feed-check { flex-shrink: 0; width: 16px; height: 16px; margin: 0; accent-color: var(--text-primary); cursor: pointer; }
    .feed-select { display: inline-flex; align-items: center; gap: 12px; min-width: 0; }
    .feed-row.checked { background-color: var(--color-container-inset); }
    .feed-notice { margin-bottom: 12px; }
    @media (max-width: 560px) { .feed-action-label { display: none; } }
  `,
  imports: [BulkBar, Icon, CategoryPicker, CategoryPill, PortfolioValueDialog, TagPill, TransactionAvatar, TransactionDrawer, TransactionFiltersBar],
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
          @if (portfolio()) {
            @if (portfolioWritable()) {
              <!-- A managed portfolio takes its value, contributions and withdrawals, never hand-made movements (classic's activity menu). -->
              <div class="popover-anchor">
                <button type="button" class="button button--secondary" [attr.aria-expanded]="portfolioMenu()" (click)="portfolioMenu.set(!portfolioMenu())">
                  <relay-icon name="plus" />Nueva
                </button>
                @if (portfolioMenu()) {
                  <div class="popover popover--menu popover--right" role="menu" animate.leave="motion-pop-out">
                    <button type="button" role="menuitem" (click)="openPortfolio('value')"><relay-icon name="chart-line" />Actualizar valor</button>
                    <button type="button" role="menuitem" (click)="openPortfolio('contribute')"><relay-icon name="arrow-down-left" />Aportación</button>
                    <button type="button" role="menuitem" (click)="openPortfolio('withdraw')"><relay-icon name="arrow-up-right" />Retirada</button>
                  </div>
                  <div class="menu-scrim" (click)="portfolioMenu.set(false)"></div>
                }
              </div>
            }
          } @else {
            <button type="button" class="button button--secondary" (click)="editing.set('new')">
              <relay-icon name="plus" />Nueva
            </button>
          }
        </div>
      </header>

      <relay-transaction-filters class="feed-filters" [(filters)]="filters" [hideAccounts]="!!accountId()" [summary]="summary()" />

      <div class="feed-columns">
        <span class="col-name feed-select">
          <input type="checkbox" class="feed-check" aria-label="Seleccionar todos los movimientos cargados" title="Seleccionar todos los cargados"
            [disabled]="!items().length" [checked]="allState() === 'all'" [indeterminate]="allState() === 'some'"
            (change)="selectAll($any($event.target).checked)" />
          Fecha
        </span>
        <span class="col-tags">Etiquetas</span>
        <span class="col-category">Categoría</span>
        <span class="col-amount">Cantidad</span>
      </div>

      @if (notice(); as message) {
        <p class="alert alert--ok feed-notice" role="status"><relay-icon name="circle-check" />{{ message }}</p>
      }
      @if (error(); as message) {
        <p class="alert alert--error" role="alert">
          {{ message }} <button type="button" class="link-button" (click)="reload()">Reintentar</button>
        </p>
      }

      <div class="feed-days">
        @for (group of groups(); track group.date) {
          <div class="feed-day">
            <div class="feed-day-summary">
              <span class="feed-select">
                <input type="checkbox" class="feed-check" [attr.aria-label]="'Seleccionar los movimientos del ' + dayLabel(group.date)"
                  [checked]="groupState(group.transactions) === 'all'" [indeterminate]="groupState(group.transactions) === 'some'"
                  (change)="selectGroup(group.transactions, $any($event.target).checked)" />
                {{ dayLabel(group.date) }} · {{ group.transactions.length }}
              </span>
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
                  [class.checked]="selected().has(transaction.id)"
                  (click)="editing.set(transaction)" (keydown.enter)="editing.set(transaction)"
                  (keydown.space)="$event.preventDefault(); editing.set(transaction)">
                  <span class="col-name feed-name">
                    <input type="checkbox" class="feed-check" [attr.aria-label]="'Seleccionar ' + transaction.name"
                      [checked]="selected().has(transaction.id)" (click)="$event.stopPropagation()"
                      (keydown.enter)="$event.stopPropagation()" (keydown.space)="$event.stopPropagation()"
                      (change)="selectGroup([transaction], $any($event.target).checked)" />
                    <relay-transaction-avatar [transaction]="transaction" />
                    <span class="feed-text">
                      <span class="feed-title">
                        <span class="truncate">{{ transaction.name }}</span>
                        @if (transaction.shared_expense && sharedExpenses()) {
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
                      <relay-category-pill [category]="transaction.category" [transfer]="!!transaction.transfer" [operation]="operationOf(transaction)" />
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
      @if (selection().length) {
        <relay-bulk-bar [selection]="selection()" (changed)="onBulk($event)" (cleared)="clearSelection()" />
      }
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

    @if (portfolioAction() === 'value' && portfolioAccount(); as account) {
      <relay-portfolio-value-dialog [accountId]="account.id" [name]="account.name" [currency]="account.currency" [current]="account.balance_cents"
        (saved)="afterPortfolio('Valor actualizado. Relay ha recalculado la rentabilidad.')" (closed)="portfolioAction.set(null)" />
    }
    @if ((portfolioAction() === 'contribute' || portfolioAction() === 'withdraw') && portfolioAccount(); as account) {
      <relay-transaction-drawer [transaction]="null" initialMode="transfer"
        [defaultAccountId]="portfolioAction() === 'withdraw' ? account.id : fundingAccountId()"
        [defaultDestinationId]="portfolioAction() === 'contribute' ? account.id : fundingAccountId()"
        (changed)="afterPortfolio(portfolioAction() === 'contribute' ? 'Aportación registrada.' : 'Retirada registrada.')"
        (closed)="portfolioAction.set(null)" />
    }
  `,
})
export class TransactionList {
  protected readonly tx = inject(Transactions);
  protected readonly sharedExpenses = inject(Session).sharedExpenses;
  protected readonly operationOf = operationOf;
  private readonly finance = inject(Finance);
  private readonly api = inject(Api);
  /** Limit the list to one account (account page). */
  readonly accountId = input<string | undefined>();
  readonly title = input<string | undefined>();
  /** The account is a managed portfolio (roboadvisor): «Nueva» offers its value, contributions and withdrawals. */
  readonly portfolio = input(false);
  protected readonly portfolioMenu = signal(false);
  protected readonly portfolioAction = signal<'value' | 'contribute' | 'withdraw' | null>(null);
  protected readonly portfolioAccount = computed(() => this.finance.allAccounts().find((account) => account.id === this.accountId()));
  /** As classic: owners and full-control users update a managed portfolio. */
  protected readonly portfolioWritable = computed(() => !!this.portfolioAccount()?.capabilities.write);
  /** Where a contribution comes from and a withdrawal goes: the first current account the user may write to. */
  protected readonly fundingAccountId = computed(
    () =>
      this.finance
        .allAccounts()
        .find((account) => account.account_type === 'depository' && !account.household && account.capabilities.write && account.status !== 'disabled')?.id,
  );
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
  /** Movements ticked for the bulk actions bar (ids of loaded rows). */
  protected readonly selected = signal<ReadonlySet<string>>(new Set());
  protected readonly selection = computed(() => this.items().filter((item) => this.selected().has(item.id)));
  protected readonly allState = computed(() => selectionState(this.selected(), this.items().map((item) => item.id)));
  /** Result of the last bulk deletion (the bar goes away with the selection). */
  protected readonly notice = signal<string | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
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
    if (transaction.kind === 'loan_interest') {
      return this.accountId() ? 'Intereses del préstamo' : `${transaction.account.name} • Intereses del préstamo`;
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

  protected groupState(transactions: readonly Transaction[]): 'none' | 'some' | 'all' {
    return selectionState(this.selected(), transactions.map((item) => item.id));
  }

  protected selectGroup(transactions: readonly Transaction[], on: boolean): void {
    this.selected.set(toggleIds(this.selected(), transactions.map((item) => item.id), on));
  }

  protected selectAll(on: boolean): void {
    this.selected.set(on ? new Set(this.items().map((item) => item.id)) : new Set());
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
  }

  /** Applies what the bulk bar changed to the loaded rows; a new date moves rows, so the list reloads. */
  protected onBulk(result: BulkResult): void {
    if (result.kind === 'deleted') {
      const gone = new Set(result.ids);
      const before = this.items().length;
      this.items.update((items) => items.filter((item) => !gone.has(item.id)));
      this.totalCount.update((count) => Math.max(0, count - (before - this.items().length)));
      this.selected.set(new Set());
      const editing = this.editing();
      if (editing && editing !== 'new' && gone.has(editing.id)) this.editing.set(null);
      this.showNotice(result.message);
    } else if (result.updates.some((update) => update.attributes.date !== undefined)) {
      this.reload();
    } else {
      const references = { categories: this.tx.categories(), merchants: this.tx.merchants(), tags: this.tx.tags() };
      for (const update of result.updates) {
        const ids = new Set(update.ids);
        this.items.update((items) => items.map((item) => (ids.has(item.id) ? applyBulkAttributes(item, update.attributes, references) : item)));
      }
      const editing = this.editing();
      if (editing && editing !== 'new') {
        const fresh = this.items().find((item) => item.id === editing.id);
        if (fresh && fresh !== editing) this.editing.set(fresh);
      }
    }
    void this.finance.refresh();
  }

  private showNotice(message: string): void {
    this.notice.set(message);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.notice.set(null), 5000);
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
    this.selected.set(new Set());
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

  /**
   * Closing balance of each listed day (account pages only). Each call fetches
   * the days between the oldest listed movement and the oldest day already
   * loaded; results merge into the map, and the cursor only moves on success
   * so a failed range is asked for again by the next page.
   */
  private async loadDayBalances(generation: number): Promise<void> {
    const accountId = this.accountId();
    const oldest = this.items().at(-1)?.date;
    if (!accountId || !oldest || (this.balancesFrom && this.balancesFrom <= oldest)) return;
    const until = this.balancesFrom;
    try {
      const rows = await fetchBalances(this.api, { account_id: accountId, start_date: oldest, end_date: until ?? undefined });
      if (generation !== this.generation) return;
      const fetched = rows.map((row) => [row.date, { cents: row.end_balance_cents, currency: row.currency }] as const);
      this.dayBalances.update((map) => new Map([...map, ...fetched]));
      if (!this.balancesFrom || oldest < this.balancesFrom) this.balancesFrom = oldest;
    } catch {
      /* the day headers simply show no balance; the next page retries the range */
    }
  }

  protected openPortfolio(action: 'value' | 'contribute' | 'withdraw'): void {
    this.portfolioMenu.set(false);
    this.portfolioAction.set(action);
  }

  protected afterPortfolio(message: string): void {
    this.portfolioAction.set(null);
    this.showNotice(message);
    this.reload();
    // The account page's chart and return follow the revision.
    this.tx.revision.update((value) => value + 1);
    void this.finance.refresh();
  }

  protected onChanged(result: DrawerResult): void {
    switch (result.kind) {
      case 'saved':
        this.items.update((items) => items.map((item) => (item.id === result.transaction.id ? result.transaction : item)));
        break;
      case 'deleted':
        this.items.update((items) => items.filter((item) => item.id !== result.id));
        this.totalCount.update((count) => Math.max(0, count - 1));
        this.selected.set(toggleIds(this.selected(), [result.id], false));
        break;
      case 'created':
      case 'reshaped':
        this.reload();
        break;
    }
    // Balances are recalculated in the background; refresh the overview.
    void this.finance.refresh();
  }
}
