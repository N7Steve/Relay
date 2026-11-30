import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Finance } from '../../core/finance';
import { Transactions } from '../../core/transactions';
import { MerchantMark, OptionPicker, type PickerOption, merchantTone } from '../../shared/category-picker';
import { Icon } from '../../shared/icon';
import { CategoryPill, TagPill } from '../../shared/pills';
import { optionLabel } from './model';

const NEUTRAL = '#737373';

type Kind = 'category' | 'merchant' | 'tag' | 'account' | 'plain';

function kindOf(key: string): Kind {
  if (key === 'transaction_category' || key === 'set_transaction_category') return 'category';
  if (key === 'transaction_merchant' || key === 'set_transaction_merchant') return 'merchant';
  if (key === 'transaction_tag' || key === 'set_transaction_tags') return 'tag';
  if (key === 'transaction_account' || key === 'set_as_transfer_or_payment') return 'account';
  return 'plain';
}

/**
 * The value box of a rule condition or action, shaped by its type: text,
 * amount, a searchable picker with pills for categories, merchants, tags and
 * accounts, tag toggles for multi-select, or a plain select.
 */
@Component({
  selector: 'relay-rule-value-input',
  imports: [FormsModule, Icon, OptionPicker, MerchantMark, CategoryPill, TagPill],
  styles: `
    :host { display: block; min-width: 0; }
    .box { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 38px; padding: 0 10px; border: 0; border-radius: 10px;
      font: inherit; font-size: 14px; text-align: left; color: var(--text-primary); background-color: var(--color-container);
      box-shadow: var(--shadow-border-xs); }
    .box:focus-within, button.box:focus-visible { outline: none; box-shadow: 0 0 0 1px var(--border-primary); }
    button.box { position: relative; padding-right: 30px; cursor: pointer; }
    button.box:hover { box-shadow: var(--shadow-border-sm); }
    .box input, .box select { flex: 1; min-width: 0; height: 36px; padding: 0; border: 0; outline: none; font: inherit; color: inherit; background: transparent; }
    .box select { appearance: none; cursor: pointer; }
    .caret { position: absolute; right: 10px; font-size: 15px; color: var(--text-secondary); pointer-events: none; }
    .select-wrap { position: relative; padding-right: 30px; }
    .placeholder { color: var(--text-subdued); }
    .suffix { font-size: 12px; color: var(--text-secondary); }
    .account { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
    .account relay-icon { color: var(--text-secondary); }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 0; }
    .tag-toggle { padding: 0; border: 0; border-radius: 999px; background: transparent; cursor: pointer; opacity: 0.45; transition: opacity 120ms ease; }
    .tag-toggle[aria-pressed='true'], .tag-toggle:hover { opacity: 1; }
    .none { font-size: 13px; color: var(--text-secondary); font-style: italic; padding: 8px 0; }
    .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `,
  template: `
    @switch (mode()) {
      @case ('none') {
        <p class="none">Sin valor que indicar.</p>
      }
      @case ('text') {
        <label class="box">
          <input [attr.aria-label]="label()" [placeholder]="placeholder()" [ngModel]="value()" (ngModelChange)="changed.emit($event)" />
        </label>
      }
      @case ('number') {
        <label class="box">
          <input type="number" inputmode="decimal" [step]="step()" [attr.aria-label]="label()" placeholder="0,00"
            [ngModel]="value()" (ngModelChange)="changed.emit($event === null ? '' : String($event))" />
          <span class="suffix">{{ currency() }}</span>
        </label>
      }
      @case ('tags') {
        <div class="tags" role="group" [attr.aria-label]="label()">
          @for (tag of tagChoices(); track tag.id) {
            <button type="button" class="tag-toggle" [attr.aria-pressed]="selectedIds().has(tag.id)" (click)="toggleTag(tag.id)">
              <relay-tag-pill [tag]="tag" />
            </button>
          } @empty {
            <span class="none">No hay etiquetas creadas.</span>
          }
        </div>
      }
      @case ('select') {
        <label class="box select-wrap">
          <select [attr.aria-label]="label()" [ngModel]="value()" (ngModelChange)="changed.emit($event)">
            @for (option of plainOptions(); track option.value) {
              <option [value]="option.value">{{ option.label }}</option>
            }
          </select>
          <relay-icon name="chevron-down" class="caret" />
        </label>
      }
      @case ('picker') {
        <button #trigger type="button" class="box" [attr.aria-label]="label()" [attr.aria-expanded]="open()" (click)="open.set(!open())">
          @switch (kind()) {
            @case ('category') {
              @if (category(); as current) {
                <relay-category-pill [category]="current" />
              } @else {
                <span class="placeholder">Elige una categoría</span>
              }
            }
            @case ('merchant') {
              @if (merchant(); as current) {
                <relay-merchant-mark [name]="current.name" [logo]="current.logo_url" /><span class="truncate">{{ current.name }}</span>
              } @else {
                <span class="placeholder">Elige un comercio</span>
              }
            }
            @case ('tag') {
              @if (tag(); as current) {
                <relay-tag-pill [tag]="current" />
              } @else {
                <span class="placeholder">Elige una etiqueta</span>
              }
            }
            @default {
              @if (selectedLabel(); as text) {
                <span class="account"><relay-icon name="wallet" /><span class="truncate">{{ text }}</span></span>
              } @else {
                <span class="placeholder">Elige una cuenta</span>
              }
            }
          }
          <relay-icon name="chevron-down" class="caret" />
        </button>
        @if (open()) {
          <relay-option-picker [anchor]="trigger" [options]="pickerOptions()" [selectedId]="value() || null" [label]="label()"
            placeholder="Buscar…" (picked)="changed.emit($event ?? '')" (closed)="open.set(false)" />
        }
      }
    }
  `,
})
export class RuleValueInput {
  private readonly tx = inject(Transactions);
  private readonly finance = inject(Finance);
  /** Condition filter key or action type. */
  readonly key = input.required<string>();
  readonly type = input.required<string>();
  /** Options the server allows ([label, value]). */
  readonly options = input<[string, string][] | null>(null);
  readonly value = input('');
  readonly label = input('Valor');
  readonly step = input(0.01);
  readonly changed = output<string>();
  protected readonly open = signal(false);
  protected readonly String = String;

  protected readonly kind = computed(() => kindOf(this.key()));
  protected readonly mode = computed(() => {
    switch (this.type()) {
      case 'function':
        return 'none';
      case 'number':
        return 'number';
      case 'multi_select':
        return 'tags';
      case 'select':
        return this.kind() === 'plain' ? 'select' : 'picker';
      default:
        return 'text';
    }
  });
  protected readonly placeholder = computed(() =>
    this.key() === 'set_transaction_name' ? 'Nueva descripción' : this.key() === 'transaction_details' ? 'Texto del banco' : 'Texto',
  );
  protected readonly currency = computed(() => this.finance.balanceSheet()?.currency ?? '');
  private readonly allowed = computed(() => new Set((this.options() ?? []).map((option) => option[1])));

  protected readonly plainOptions = computed(() =>
    (this.options() ?? []).map(([label, value]) => ({ value, label: optionLabel(this.key(), value, label) })),
  );

  protected readonly pickerOptions = computed<PickerOption[]>(() => {
    const options = this.options() ?? [];
    switch (this.kind()) {
      case 'category': {
        const categories = this.tx.categories();
        return options.map(([label, value]) => {
          const category = categories.find((item) => item.id === value);
          return {
            id: value,
            name: category?.name ?? label,
            color: category?.color || NEUTRAL,
            icon: category?.icon || 'shapes',
            depth: category?.parent ? 1 : 0,
            keywords: category?.parent?.name,
          };
        });
      }
      case 'merchant': {
        const merchants = this.tx.merchants();
        return options.map(([label, value]) => {
          const merchant = merchants.find((item) => item.id === value);
          return { id: value, name: merchant?.name ?? label, color: merchantTone(merchant?.name ?? label), logo: merchant?.logo_url ?? null };
        });
      }
      case 'tag': {
        const tags = this.tx.tags();
        return options.map(([label, value]) => ({ id: value, name: label, color: tags.find((tag) => tag.id === value)?.color || NEUTRAL, icon: 'tag' }));
      }
      default:
        return options.map(([label, value]) => ({ id: value, name: label, color: NEUTRAL, icon: 'wallet' }));
    }
  });

  protected readonly category = computed(() => this.tx.categories().find((item) => item.id === this.value()) ?? null);
  protected readonly merchant = computed(() => this.tx.merchants().find((item) => item.id === this.value()) ?? null);
  protected readonly tag = computed(() => this.tx.tags().find((item) => item.id === this.value()) ?? null);
  protected readonly selectedLabel = computed(() => (this.options() ?? []).find((option) => option[1] === this.value())?.[0] ?? null);

  protected readonly selectedIds = computed(() => new Set(this.value().split(',').filter(Boolean)));
  protected readonly tagChoices = computed(() => this.tx.tags().filter((tag) => !this.options() || this.allowed().has(tag.id)));

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
  }

  protected toggleTag(id: string): void {
    const ids = new Set(this.selectedIds());
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    this.changed.emit([...ids].join(','));
  }
}
