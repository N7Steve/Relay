import { Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';
import { Finance } from '../core/finance';
import { Session } from '../core/session';
import { formatMoney, minorUnits } from '../core/format';
import {
  DATE_PRESETS,
  type DatePreset,
  TYPE_OPTIONS,
  type TransactionFilters,
  type TransactionType,
  UNCATEGORIZED,
  activeFilterCount,
  emptyFilters,
  filterAmount,
  periodRange,
} from '../core/transaction-filters';
import { Transactions, categoryOptions } from '../core/transactions';
import { AccountLogo } from './account-logo';
import { Icon } from './icon';

type Section = 'date' | 'type' | 'amount' | 'category' | 'tag' | 'merchant' | 'account';
type ListField = 'categoryIds' | 'tagIds' | 'merchantIds' | 'accountIds';

interface Option {
  id: string;
  label: string;
  color?: string;
  icon?: string;
  logo?: string | null;
  depth?: number;
  hint?: string;
}

interface Chip {
  key: string;
  label: string;
  icon: string;
  color: string;
  clear: () => void;
}

const NEUTRAL = '#737373';
/** Long option lists (merchants) render this many rows until the search narrows them. */
const LIST_LIMIT = 150;

const AMOUNT_PRESETS: { label: string; min: string; max: string }[] = [
  { label: 'Menos de 20', min: '', max: '20' },
  { label: '20 – 100', min: '20', max: '100' },
  { label: '100 – 500', min: '100', max: '500' },
  { label: 'Más de 500', min: '500', max: '' },
  { label: 'Más de 1.000', min: '1000', max: '' },
];

const shortDay = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

function dayText(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  return shortDay.format(new Date(year, month - 1, day));
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/**
 * Search box, a "Filtros" panel and removable chips for a transaction list: dates, type,
 * amount, categories, tags, merchants and accounts, all combinable. Edits apply at once
 * through the two-way `filters` model.
 */
@Component({
  selector: 'relay-transaction-filters',
  imports: [Icon, AccountLogo],
  host: { class: 'txf' },
  styles: `
    :host { display: flex; flex-direction: column; gap: 10px; }
    .txf-bar { display: flex; gap: 8px; align-items: center; }
    .txf-trigger.active { border-color: var(--border-primary); background-color: var(--color-container-inset); }
    .txf-anchor { position: relative; }
    .txf-panel {
      position: absolute; top: calc(100% + 6px); right: 0; z-index: 50;
      display: grid; grid-template-columns: 190px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto;
      width: min(720px, calc(100vw - 32px)); height: min(480px, calc(100vh - 160px));
      overflow: hidden; border-radius: 14px; background-color: var(--color-container); box-shadow: var(--shadow-border-lg);
      animation: pop 140ms ease-out;
    }
    .txf-nav {
      display: flex; flex-direction: column; gap: 2px; padding: 8px; overflow-y: auto;
      border-right: 1px solid var(--divider); background-color: var(--color-container-inset);
    }
    .txf-nav button {
      display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border: 0; border-radius: 8px;
      font-size: 14px; text-align: left; color: var(--text-secondary); background: transparent; cursor: pointer;
    }
    .txf-nav button:hover { color: var(--text-primary); background-color: var(--color-container-inset-hover); }
    .txf-nav button.current { color: var(--text-primary); font-weight: var(--font-weight-medium); background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
    .txf-nav .icon { width: 16px; height: 16px; flex-shrink: 0; }
    .txf-nav-label { flex: 1; min-width: 0; }
    .txf-dot { min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; font-size: 11px; line-height: 18px; text-align: center;
      color: var(--text-inverse); background-color: var(--bg-inverse); }
    .txf-body { display: flex; flex-direction: column; gap: 14px; min-height: 0; padding: 16px; overflow-y: auto; }
    .txf-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 15px; font-weight: var(--font-weight-semibold); }
    .txf-hint { margin: -8px 0 0; font-size: 12.5px; color: var(--text-secondary); }
    .txf-footer {
      grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 10px 12px; border-top: 1px solid var(--divider);
    }
    .txf-presets { display: flex; flex-wrap: wrap; gap: 6px; }
    .txf-option {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border: 1px solid var(--border-secondary); border-radius: 999px;
      font-size: 13px; color: var(--text-primary); background-color: var(--color-container); cursor: pointer;
    }
    .txf-option:hover { background-color: var(--color-container-inset); }
    .txf-option.on { border-color: transparent; color: var(--text-inverse); background-color: var(--bg-inverse); }
    .txf-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .txf-types { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .txf-type {
      --tone: var(--text-secondary);
      display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 12px; border: 1px solid var(--border-secondary);
      border-radius: 12px; font-size: 14px; font-weight: var(--font-weight-medium); text-align: left; color: var(--text-primary);
      background-color: var(--color-container); cursor: pointer;
    }
    .txf-type:hover { background-color: var(--color-container-inset); }
    .txf-type.on { border-color: color-mix(in oklab, var(--tone) 55%, transparent); background-color: color-mix(in oklab, var(--tone) 8%, var(--color-container)); }
    .txf-type-icon { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 10px; color: var(--tone);
      background-color: color-mix(in oklab, var(--tone) 13%, transparent); }
    .txf-type-icon .icon { width: 16px; height: 16px; }
    .txf-search { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border: 1px solid var(--border-secondary); border-radius: 8px;
      color: var(--text-secondary); background-color: var(--color-container); }
    .txf-search:focus-within { border-color: var(--border-primary); }
    .txf-search .icon { width: 15px; height: 15px; }
    .txf-search input { flex: 1; min-width: 0; padding: 0; border: 0; outline: none; font-size: 14px; color: var(--text-primary); background: transparent; }
    .txf-list { display: flex; flex-direction: column; gap: 1px; margin: 0; padding: 0; list-style: none; }
    .txf-item {
      display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 8px; border: 0; border-radius: 8px;
      font-size: 14px; text-align: left; color: var(--text-primary); background: transparent; cursor: pointer;
    }
    .txf-item:hover { background-color: var(--color-container-inset); }
    .txf-item.on { background-color: var(--color-container-inset); font-weight: var(--font-weight-medium); }
    .txf-item--child { padding-left: 30px; }
    .txf-box { display: grid; place-items: center; flex-shrink: 0; width: 18px; height: 18px; border: 1.5px solid var(--border-primary); border-radius: 5px; color: transparent; }
    .txf-item.on .txf-box { border-color: transparent; color: var(--text-inverse); background-color: var(--bg-inverse); }
    .txf-box .icon { width: 12px; height: 12px; }
    .txf-swatch { display: grid; place-items: center; flex-shrink: 0; width: 26px; height: 26px; border-radius: 999px; color: var(--tone);
      background-color: color-mix(in oklab, var(--tone) 13%, transparent); }
    .txf-swatch .icon { width: 14px; height: 14px; }
    .txf-swatch--dot { width: 10px; height: 10px; margin: 0 8px; background-color: var(--tone); }
    .txf-logo { width: 26px; height: 26px; flex-shrink: 0; border-radius: 8px; object-fit: cover; }
    .txf-item-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .txf-item-hint { font-size: 12px; font-weight: normal; color: var(--text-secondary); }
    .txf-more { padding: 8px; font-size: 12.5px; color: var(--text-secondary); }
    .txf-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .txf-chip-x { padding: 1px; border-radius: 999px; color: var(--text-secondary); }
    .txf-summary { margin-left: auto; font-size: 13px; color: var(--text-secondary); }
    @media (max-width: 640px) {
      .txf-panel {
        position: fixed; inset: auto 0 0 0; top: auto; width: 100%; height: min(85vh, 640px);
        grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto; border-radius: 18px 18px 0 0;
      }
      .txf-nav { flex-direction: row; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--divider); }
      .txf-nav button { width: auto; flex-shrink: 0; }
      .txf-types { grid-template-columns: minmax(0, 1fr); }
      .txf-type { flex-direction: row; align-items: center; }
      .txf-scrim { background-color: var(--color-alpha-black-400); }
    }
  `,
  template: `
    <div class="txf-bar">
      <label class="search">
        <relay-icon name="search" />
        <input type="search" [placeholder]="placeholder()" [attr.aria-label]="placeholder()" [value]="searchText()"
          (input)="onSearch($any($event.target).value)" />
      </label>
      <div class="txf-anchor">
        <button type="button" class="button button--outline txf-trigger" [class.active]="open()" [attr.aria-expanded]="open()"
          aria-haspopup="dialog" (click)="toggle()">
          <relay-icon name="list-filter" /><span>Filtros</span>
          @if (count()) {
            <span class="count">{{ count() }}</span>
          }
        </button>
        @if (open()) {
          <div class="menu-scrim txf-scrim" (click)="open.set(false)"></div>
          <div class="txf-panel" role="dialog" aria-label="Filtros de movimientos" animate.leave="motion-pop-out" (keydown.escape)="open.set(false)">
            <nav class="txf-nav" aria-label="Tipos de filtro">
              @for (item of sections(); track item.value) {
                <button type="button" [class.current]="section() === item.value" [attr.aria-current]="section() === item.value"
                  (click)="section.set(item.value); query.set('')">
                  <relay-icon [name]="item.icon" />
                  <span class="txf-nav-label">{{ item.label }}</span>
                  @if (item.count) {
                    <span class="txf-dot">{{ item.count }}</span>
                  }
                </button>
              }
            </nav>

            <div class="txf-body">
              @switch (section()) {
                @case ('date') {
                  <p class="txf-title">Fecha</p>
                  <div class="txf-presets" role="radiogroup" aria-label="Periodo">
                    @for (preset of presets; track preset.value) {
                      <button type="button" role="radio" class="txf-option" [class.on]="filters().period === preset.value"
                        [attr.aria-checked]="filters().period === preset.value" (click)="setPeriod(preset.value)">{{ preset.label }}</button>
                    }
                  </div>
                  <div class="txf-fields">
                    <label class="form-field">
                      <span class="form-field__label">Desde</span>
                      <input class="form-field__input" type="date" [value]="dateBounds().start ?? ''" [max]="dateBounds().end ?? ''"
                        (change)="setDate('from', $any($event.target).value)" />
                    </label>
                    <label class="form-field">
                      <span class="form-field__label">Hasta</span>
                      <input class="form-field__input" type="date" [value]="dateBounds().end ?? ''" [min]="dateBounds().start ?? ''"
                        (change)="setDate('to', $any($event.target).value)" />
                    </label>
                  </div>
                }
                @case ('type') {
                  <p class="txf-title">Tipo de movimiento</p>
                  <p class="txf-hint">Marca uno o varios. Las transferencias entre tus cuentas no cuentan como gasto ni ingreso.</p>
                  <div class="txf-types">
                    @for (option of typeOptions; track option.value) {
                      <button type="button" class="txf-type" [class.on]="hasType(option.value)" [attr.aria-pressed]="hasType(option.value)"
                        [style.--tone]="option.tone" (click)="toggleType(option.value)">
                        <span class="txf-type-icon"><relay-icon [name]="option.icon" /></span>{{ option.label }}
                      </button>
                    }
                  </div>
                }
                @case ('amount') {
                  <p class="txf-title">Importe</p>
                  <p class="txf-hint">Tamaño del movimiento, sea gasto o ingreso, en la moneda de su cuenta.</p>
                  <div class="txf-presets">
                    @for (preset of amountPresets; track preset.label) {
                      <button type="button" class="txf-option" [class.on]="amountPresetOn(preset)" (click)="setAmount(preset.min, preset.max)">{{ preset.label }}</button>
                    }
                  </div>
                  <div class="txf-fields">
                    <label class="form-field">
                      <span class="form-field__label">Mínimo</span>
                      <input class="form-field__input" inputmode="decimal" placeholder="0,00" [value]="filters().minAmount"
                        (change)="setAmount($any($event.target).value, filters().maxAmount)" (keydown.enter)="$any($event.target).blur()" />
                    </label>
                    <label class="form-field">
                      <span class="form-field__label">Máximo</span>
                      <input class="form-field__input" inputmode="decimal" placeholder="Sin límite" [value]="filters().maxAmount"
                        (change)="setAmount(filters().minAmount, $any($event.target).value)" (keydown.enter)="$any($event.target).blur()" />
                    </label>
                  </div>
                }
                @default {
                  <p class="txf-title">
                    {{ listTitle() }}
                    @if (selectedCount()) {
                      <button type="button" class="link-button small" (click)="clearList()">Quitar {{ selectedCount() }}</button>
                    }
                  </p>
                  <label class="txf-search">
                    <relay-icon name="search" />
                    <input type="search" [placeholder]="'Buscar ' + listTitle().toLowerCase() + '…'" [value]="query()"
                      (input)="query.set($any($event.target).value)" />
                  </label>
                  <ul class="txf-list">
                    @for (option of visibleOptions().items; track option.id) {
                      <li>
                        <button type="button" class="txf-item" [class.on]="isSelected(option.id)" [class.txf-item--child]="option.depth"
                          [attr.aria-pressed]="isSelected(option.id)" (click)="toggleOption(option.id)">
                          <span class="txf-box"><relay-icon name="check" /></span>
                          @if (section() === 'account') {
                            <relay-account-logo [account]="accountOf(option.id)!" />
                          } @else if (option.logo) {
                            <img class="txf-logo" [src]="option.logo" alt="" loading="lazy" />
                          } @else if (option.icon) {
                            <span class="txf-swatch" [style.--tone]="option.color"><relay-icon [name]="option.icon" /></span>
                          } @else {
                            <span class="txf-swatch txf-swatch--dot" [style.--tone]="option.color"></span>
                          }
                          <span class="txf-item-label">{{ option.label }}</span>
                          @if (option.hint) {
                            <span class="txf-item-hint">{{ option.hint }}</span>
                          }
                        </button>
                      </li>
                    } @empty {
                      <li class="txf-more">{{ query() ? 'Nada coincide con «' + query() + '».' : 'No hay opciones.' }}</li>
                    }
                  </ul>
                  @if (visibleOptions().hidden) {
                    <p class="txf-more">Y {{ visibleOptions().hidden }} más: escribe para buscarlos.</p>
                  }
                }
              }
            </div>

            <footer class="txf-footer">
              <button type="button" class="link-button" [disabled]="!count()" (click)="clearAll()">Quitar todos los filtros</button>
              <button type="button" class="button button--primary button--small" (click)="open.set(false)">Listo</button>
            </footer>
          </div>
        }
      </div>
    </div>

    @if (chips().length || summary()) {
      <div class="txf-chips" aria-label="Filtros activos">
        @for (chip of chips(); track chip.key) {
          <button type="button" class="filter-chip" [style.--pill]="chip.color" [attr.aria-label]="'Quitar filtro ' + chip.label" (click)="chip.clear()">
            <relay-icon [name]="chip.icon" />
            <span class="truncate">{{ chip.label }}</span>
            <relay-icon name="x" class="filter-chip-x" />
          </button>
        }
        @if (chips().length > 1) {
          <button type="button" class="link-button small" (click)="clearAll()">Quitar todo</button>
        }
        @if (summary(); as text) {
          <span class="txf-summary">{{ text }}</span>
        }
      </div>
    }
  `,
})
export class TransactionFiltersBar {
  private readonly tx = inject(Transactions);
  private readonly finance = inject(Finance);
  private readonly session = inject(Session);
  readonly filters = model.required<TransactionFilters>();
  /** Account page: the account filter does not apply. */
  readonly hideAccounts = input(false);
  /** Result line next to the chips ("124 movimientos"). */
  readonly summary = input<string | null>(null);
  readonly placeholder = input('Buscar por concepto, comercio o nota…');

  protected readonly open = signal(false);
  protected readonly section = signal<Section>('date');
  protected readonly query = signal('');
  protected readonly searchText = signal('');
  protected readonly presets = DATE_PRESETS.filter((preset) => preset.value !== 'custom');
  protected readonly typeOptions = TYPE_OPTIONS;
  protected readonly amountPresets = AMOUNT_PRESETS;
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly count = computed(() => activeFilterCount(this.filters()));
  protected readonly dateBounds = computed(() => periodRange(this.filters()));

  private readonly accounts = computed(() => (this.finance.accounts() ?? []).filter((account) => account.status !== 'pending_deletion'));

  protected readonly sections = computed(() => {
    const filters = this.filters();
    const items: { value: Section; label: string; icon: string; count: number }[] = [
      { value: 'date', label: 'Fecha', icon: 'calendar', count: Number(filters.period !== 'all') },
      { value: 'type', label: 'Tipo', icon: 'arrow-right-left', count: filters.types.length },
      { value: 'amount', label: 'Importe', icon: 'banknote', count: Number(!!filterAmount(filters.minAmount) || !!filterAmount(filters.maxAmount)) },
      { value: 'category', label: 'Categorías', icon: 'shapes', count: filters.categoryIds.length },
      { value: 'tag', label: 'Etiquetas', icon: 'tag', count: filters.tagIds.length },
      { value: 'merchant', label: 'Comercios', icon: 'store', count: filters.merchantIds.length },
    ];
    if (!this.hideAccounts()) items.push({ value: 'account', label: 'Cuentas', icon: 'wallet', count: filters.accountIds.length });
    return items;
  });

  private readonly field = computed<ListField>(() => {
    switch (this.section()) {
      case 'tag':
        return 'tagIds';
      case 'merchant':
        return 'merchantIds';
      case 'account':
        return 'accountIds';
      default:
        return 'categoryIds';
    }
  });

  protected readonly listTitle = computed(() => this.sections().find((item) => item.value === this.section())?.label ?? '');
  protected readonly selectedCount = computed(() => this.filters()[this.field()].length);

  private readonly options = computed<Option[]>(() => {
    switch (this.section()) {
      case 'category':
        return [
          { id: UNCATEGORIZED, label: 'Sin categoría', color: NEUTRAL, icon: 'circle-dashed' },
          ...categoryOptions(this.tx.categories()).map(({ category, depth }) => ({
            id: category.id,
            label: category.name,
            color: category.color || NEUTRAL,
            icon: category.icon || 'shapes',
            depth,
            hint: !depth && category.subcategories_count ? 'incluye subcategorías' : undefined,
          })),
        ];
      case 'tag':
        return this.tx.tags().map((tag) => ({ id: tag.id, label: tag.name, color: tag.color || NEUTRAL }));
      case 'merchant':
        return [...this.tx.merchants()]
          .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }))
          .map((merchant) => ({ id: merchant.id, label: merchant.name, logo: merchant.logo_url, icon: 'store', color: NEUTRAL }));
      case 'account':
        return this.accounts().map((account) => ({ id: account.id, label: account.name, hint: account.owner?.name }));
      default:
        return [];
    }
  });

  /** Options matching the search, selected ones first, cut at LIST_LIMIT. */
  protected readonly visibleOptions = computed(() => {
    const needle = fold(this.query().trim());
    const selected = new Set(this.filters()[this.field()]);
    let items = this.options().filter((option) => !needle || fold(option.label).includes(needle));
    if (this.section() === 'merchant') items = [...items.filter((o) => selected.has(o.id)), ...items.filter((o) => !selected.has(o.id))];
    return { items: items.slice(0, LIST_LIMIT), hidden: Math.max(0, items.length - LIST_LIMIT) };
  });

  protected readonly chips = computed<Chip[]>(() => {
    const filters = this.filters();
    const chips: Chip[] = [];
    if (filters.period !== 'all') {
      const { start, end } = this.dateBounds();
      const preset = DATE_PRESETS.find((item) => item.value === filters.period);
      const label =
        filters.period === 'custom'
          ? start && end
            ? `${dayText(start)} – ${dayText(end)}`
            : start
              ? `Desde ${dayText(start)}`
              : end
                ? `Hasta ${dayText(end)}`
                : ''
          : (preset?.label ?? '');
      if (label) chips.push({ key: 'date', label, icon: 'calendar', color: NEUTRAL, clear: () => this.patch({ period: 'all', from: '', to: '' }) });
    }
    if (filters.types.length) {
      const label = TYPE_OPTIONS.filter((option) => filters.types.includes(option.value)).map((option) => option.label).join(', ');
      const single = filters.types.length === 1 ? TYPE_OPTIONS.find((option) => option.value === filters.types[0]) : null;
      chips.push({ key: 'type', label, icon: single?.icon ?? 'arrow-right-left', color: single?.tone ?? NEUTRAL, clear: () => this.patch({ types: [] }) });
    }
    const min = filterAmount(filters.minAmount);
    const max = filterAmount(filters.maxAmount);
    if (min || max) {
      const currency = this.currency();
      const money = (value: string) => formatMoney(Math.round(Number(value) * minorUnits(currency)), currency);
      const label = min && max ? `${money(min)} – ${money(max)}` : min ? `Desde ${money(min)}` : `Hasta ${money(max)}`;
      chips.push({ key: 'amount', label, icon: 'banknote', color: NEUTRAL, clear: () => this.patch({ minAmount: '', maxAmount: '' }) });
    }
    const categories = new Map(this.tx.categories().map((category) => [category.id, category]));
    this.listChip(chips, 'categoryIds', 'shapes', (id) => {
      if (id === UNCATEGORIZED) return { label: 'Sin categoría', color: NEUTRAL, icon: 'circle-dashed' };
      const category = categories.get(id);
      return { label: category?.name ?? 'Categoría', color: category?.color || NEUTRAL, icon: category?.icon || 'shapes' };
    });
    const tags = new Map(this.tx.tags().map((tag) => [tag.id, tag]));
    this.listChip(chips, 'tagIds', 'tag', (id) => ({ label: tags.get(id)?.name ?? 'Etiqueta', color: tags.get(id)?.color || NEUTRAL }));
    const merchants = new Map(this.tx.merchants().map((merchant) => [merchant.id, merchant]));
    this.listChip(chips, 'merchantIds', 'store', (id) => ({ label: merchants.get(id)?.name ?? 'Comercio', color: NEUTRAL }));
    if (!this.hideAccounts()) {
      const accounts = new Map(this.accounts().map((account) => [account.id, account]));
      this.listChip(chips, 'accountIds', 'wallet', (id) => ({ label: accounts.get(id)?.name ?? 'Cuenta', color: NEUTRAL }));
    }
    return chips;
  });

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
    if (!this.finance.accounts()) void this.finance.refresh();
    // The search box follows filters set from outside (a link, "Quitar todo").
    effect(() => {
      const search = this.filters().search;
      untracked(() => {
        if (search !== this.searchText().trim()) this.searchText.set(search);
      });
    });
  }

  protected toggle(): void {
    this.open.update((value) => !value);
    this.query.set('');
  }

  protected onSearch(value: string): void {
    this.searchText.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.patch({ search: value.trim() }), 250);
  }

  protected setPeriod(period: DatePreset): void {
    this.patch({ period, from: '', to: '' });
  }

  /** Typing a date turns the period into a custom one, keeping the other bound of the current period. */
  protected setDate(bound: 'from' | 'to', value: string): void {
    const { start, end } = this.dateBounds();
    const next = { from: start ?? '', to: end ?? '', [bound]: value };
    this.patch({ period: next.from || next.to ? 'custom' : 'all', ...next });
  }

  protected hasType(type: TransactionType): boolean {
    return this.filters().types.includes(type);
  }

  protected toggleType(type: TransactionType): void {
    const types = this.filters().types;
    this.patch({ types: types.includes(type) ? types.filter((item) => item !== type) : [...types, type] });
  }

  protected amountPresetOn(preset: { min: string; max: string }): boolean {
    return filterAmount(this.filters().minAmount) === preset.min && filterAmount(this.filters().maxAmount) === preset.max;
  }

  protected setAmount(min: string, max: string): void {
    this.patch({ minAmount: filterAmount(min), maxAmount: filterAmount(max) });
  }

  protected isSelected(id: string): boolean {
    return this.filters()[this.field()].includes(id);
  }

  protected toggleOption(id: string): void {
    const field = this.field();
    const values = this.filters()[field];
    this.patch({ [field]: values.includes(id) ? values.filter((value) => value !== id) : [...values, id] });
  }

  protected clearList(): void {
    this.patch({ [this.field()]: [] });
  }

  protected clearAll(): void {
    this.searchText.set('');
    clearTimeout(this.searchTimer);
    this.filters.set(emptyFilters());
  }

  protected accountOf(id: string) {
    return this.accounts().find((account) => account.id === id);
  }

  private currency(): string {
    return this.session.family()?.currency ?? 'EUR';
  }

  private patch(changes: Partial<TransactionFilters>): void {
    this.filters.update((filters) => ({ ...filters, ...changes }));
  }

  /** One chip per list filter: its value, or the first one and how many more. */
  private listChip(
    chips: Chip[],
    field: ListField,
    fallbackIcon: string,
    look: (id: string) => { label: string; color: string; icon?: string },
  ): void {
    const ids = this.filters()[field];
    if (!ids.length) return;
    const first = look(ids[0]);
    chips.push({
      key: field,
      label: ids.length > 1 ? `${first.label} +${ids.length - 1}` : first.label,
      icon: ids.length > 1 ? fallbackIcon : (first.icon ?? fallbackIcon),
      color: ids.length > 1 ? NEUTRAL : first.color,
      clear: () => this.patch({ [field]: [] }),
    });
  }
}
