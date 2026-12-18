import {
  Component,
  type ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../core/api';
import { Transactions, categoryOptions } from '../core/transactions';
import { Icon } from './icon';

const PANEL_WIDTH = 280;
const PANEL_MAX_HEIGHT = 360;
const NEUTRAL = '#737373';

/** Token colours for merchants, which the API sends without one. */
const MERCHANT_TONES = [
  'var(--color-blue-500)',
  'var(--color-green-500)',
  'var(--color-orange-500)',
  'var(--color-violet-500)',
  'var(--color-red-500)',
  'var(--color-indigo-500)',
  'var(--color-yellow-600)',
];

/** Case- and accent-insensitive text for searching. */
export function searchable(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** A stable colour for a name (merchants without logo). */
export function merchantTone(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return MERCHANT_TONES[Math.abs(hash) % MERCHANT_TONES.length];
}

/** Where to open a floating panel next to its trigger, kept inside the viewport. */
export function panelPosition(
  anchor: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>,
  viewport: { width: number; height: number },
  size = { width: PANEL_WIDTH, height: PANEL_MAX_HEIGHT },
): { top: number; left: number } {
  const margin = 8;
  const below = anchor.bottom + 6;
  const top = below + size.height > viewport.height - margin ? Math.max(margin, anchor.top - 6 - size.height) : below;
  const left = Math.min(Math.max(margin, anchor.left), viewport.width - size.width - margin);
  return { top, left: Math.max(margin, left) };
}

export interface PickerOption {
  id: string;
  name: string;
  color: string;
  /** Lucide icon; without it the option shows its logo or initial. */
  icon?: string;
  logo?: string | null;
  depth?: number;
  /** Extra text that also matches the search (e.g. the parent category). */
  keywords?: string;
}

/**
 * Floating searchable menu: search box, options with an icon, logo or
 * initial on a tinted dot, keyboard navigation. Placed with fixed
 * coordinates so scrolling containers never clip it, and its host takes no
 * room in the layout around it.
 */
@Component({
  selector: 'relay-option-picker',
  imports: [FormsModule, Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="picker-scrim" (click)="closed.emit()" (contextmenu)="$event.preventDefault(); closed.emit()"></div>
    <div class="picker" animate.leave="motion-pop-out" role="dialog" [attr.aria-label]="label()" [style.top.px]="position().top" [style.left.px]="position().left"
      (keydown.escape)="$event.stopPropagation(); closed.emit()" (click)="$event.stopPropagation()">
      <label class="picker-search">
        <relay-icon name="search" />
        <input #search type="search" [placeholder]="placeholder()" [attr.aria-label]="placeholder()" [ngModel]="query()"
          (ngModelChange)="query.set($event); active.set(0)" (keydown)="onKey($event)" />
      </label>
      <ul class="picker-list" role="listbox" [attr.aria-label]="label()">
        @for (option of filtered(); track option.id; let i = $index) {
          <li>
            <button type="button" role="option" class="picker-option" [class.picker-option--child]="option.depth"
              [class.active]="i === active()" [attr.aria-selected]="option.id === (selectedId() ?? '')"
              (mouseenter)="active.set(i)" (click)="choose(option.id)">
              <span class="picker-dot" [style.--pill]="option.color">
                @if (option.icon) {
                  <relay-icon [name]="option.icon" />
                } @else if (option.logo && !broken().has(option.id)) {
                  <img [src]="option.logo" alt="" loading="lazy" (error)="markBroken(option.id)" />
                } @else {
                  <span class="picker-initial">{{ option.name.charAt(0) }}</span>
                }
              </span>
              <span class="truncate">{{ option.name }}</span>
              @if (option.id === (selectedId() ?? '')) {
                <relay-icon name="check" class="picker-check" />
              }
            </button>
          </li>
        } @empty {
          @if (!creatable()) {
            <li class="picker-empty muted small">Sin resultados.</li>
          }
        }
        @if (creatable(); as name) {
          <li>
            <button type="button" role="option" class="picker-option" [class.active]="active() === filtered().length"
              [attr.aria-selected]="false" [disabled]="creating()" (mouseenter)="active.set(filtered().length)" (click)="create.emit(name)">
              <span class="picker-dot" [style.--pill]="neutral"><relay-icon [name]="creating() ? 'loader-circle' : 'plus'" [class.spin]="creating()" /></span>
              <span class="truncate">{{ createLabel() }} «{{ name }}»</span>
            </button>
          </li>
        }
        @if (createError(); as message) {
          <li class="picker-empty"><p class="alert alert--error" role="alert">{{ message }}</p></li>
        }
      </ul>
    </div>
  `,
})
export class OptionPicker {
  readonly anchor = input.required<HTMLElement>();
  readonly options = input.required<PickerOption[]>();
  readonly selectedId = input<string | null>(null);
  readonly label = input('Elegir');
  readonly placeholder = input('Buscar…');
  /** When set, a search with no exact match offers this action with the typed text (e.g. "Añadir comercio"). */
  readonly createLabel = input<string | null>(null);
  readonly creating = input(false);
  readonly createError = input<string | null>(null);
  readonly picked = output<string | null>();
  readonly closed = output<void>();
  /** The trimmed search text, when the create action is chosen. The host closes the picker once done. */
  readonly create = output<string>();

  protected readonly neutral = NEUTRAL;
  protected readonly query = signal('');
  protected readonly active = signal(0);
  protected readonly broken = signal(new Set<string>());
  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');
  protected readonly position = signal({ top: 0, left: 0 });

  protected readonly filtered = computed(() => {
    const query = searchable(this.query().trim());
    if (!query) return this.options();
    return this.options().filter((option) => searchable(`${option.name} ${option.keywords ?? ''}`).includes(query));
  });

  /** The typed name to create, when creating is enabled and no option already has that name. */
  protected readonly creatable = computed(() => {
    const name = this.query().trim();
    if (!this.createLabel() || !name) return null;
    const wanted = searchable(name);
    return this.options().some((option) => option.id && searchable(option.name) === wanted) ? null : name;
  });

  constructor() {
    afterNextRender(() => {
      this.position.set(
        panelPosition(this.anchor().getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }),
      );
      this.search().nativeElement.focus({ preventScroll: true });
    });
  }

  protected markBroken(id: string): void {
    this.broken.update((ids) => new Set(ids).add(id));
  }

  protected onKey(event: KeyboardEvent): void {
    const count = this.filtered().length + (this.creatable() ? 1 : 0);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.active.update((index) => Math.min(count - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.active.update((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = this.filtered()[this.active()];
      const name = this.creatable();
      if (option) this.choose(option.id);
      else if (name && !this.creating()) this.create.emit(name);
    }
  }

  protected choose(id: string): void {
    this.picked.emit(id || null);
    this.closed.emit();
  }
}

/** Category menu (classic category dropdown): the tree with icons and colours, and "Sin categoría". */
@Component({
  selector: 'relay-category-picker',
  imports: [OptionPicker],
  host: { style: 'display: contents' },
  template: `
    <relay-option-picker [anchor]="anchor()" [options]="options()" [selectedId]="selectedId()" label="Elegir categoría"
      placeholder="Buscar categoría…" (picked)="picked.emit($event)" (closed)="closed.emit()" />
  `,
})
export class CategoryPicker {
  private readonly tx = inject(Transactions);
  readonly anchor = input.required<HTMLElement>();
  readonly selectedId = input<string | null>(null);
  readonly picked = output<string | null>();
  readonly closed = output<void>();

  protected readonly options = computed<PickerOption[]>(() => [
    { id: '', name: 'Sin categoría', color: NEUTRAL, icon: 'circle-dashed' },
    ...categoryOptions(this.tx.categories()).map(({ category, depth }) => ({
      id: category.id,
      name: category.name,
      color: category.color || NEUTRAL,
      icon: category.icon || 'shapes',
      depth,
      keywords: category.parent?.name,
    })),
  ]);

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
  }
}

/** Merchant menu with each merchant's logo, or its initial on a stable colour. */
@Component({
  selector: 'relay-merchant-picker',
  imports: [OptionPicker],
  host: { style: 'display: contents' },
  template: `
    <relay-option-picker [anchor]="anchor()" [options]="options()" [selectedId]="selectedId()" label="Elegir comercio"
      placeholder="Buscar comercio…" createLabel="Añadir comercio" [creating]="creating()" [createError]="createError()"
      (picked)="picked.emit($event)" (closed)="closed.emit()" (create)="create($event)" />
  `,
})
export class MerchantPicker {
  private readonly tx = inject(Transactions);
  readonly anchor = input.required<HTMLElement>();
  readonly selectedId = input<string | null>(null);
  readonly picked = output<string | null>();
  readonly closed = output<void>();

  protected readonly options = computed<PickerOption[]>(() => [
    { id: '', name: 'Sin comercio', color: NEUTRAL, icon: 'circle-dashed' },
    ...[...this.tx.merchants()]
      .sort((a, b) => a.name.localeCompare(b.name, 'es'))
      .map((merchant) => ({ id: merchant.id, name: merchant.name, color: merchantTone(merchant.name), logo: merchant.logo_url })),
  ]);
  protected readonly creating = signal(false);
  protected readonly createError = signal<string | null>(null);

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
  }

  /** Creates a household merchant with the searched name and picks it. */
  protected async create(name: string): Promise<void> {
    if (this.creating()) return;
    this.creating.set(true);
    this.createError.set(null);
    try {
      const merchant = await this.tx.createMerchant(name);
      this.picked.emit(merchant.id);
      this.closed.emit();
    } catch (err) {
      this.createError.set(errorMessage(err));
    } finally {
      this.creating.set(false);
    }
  }
}

/** Merchant logo or initial, for the selected merchant in forms. */
@Component({
  selector: 'relay-merchant-mark',
  host: { class: 'merchant-mark', '[style.--pill]': 'tone()' },
  template: `
    @if (shown(); as url) {
      <img [src]="url" alt="" loading="lazy" (error)="failed.set(url)" />
    } @else {
      <span>{{ name().charAt(0) }}</span>
    }
  `,
})
export class MerchantMark {
  readonly name = input.required<string>();
  readonly logo = input<string | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly shown = computed(() => {
    const url = this.logo();
    return url !== this.failed() ? url : null;
  });
  protected readonly tone = computed(() => merchantTone(this.name()));
}
