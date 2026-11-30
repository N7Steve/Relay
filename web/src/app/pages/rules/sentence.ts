import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { Finance } from '../../core/finance';
import type { CategoryRef, Tag } from '../../core/transactions';
import { Transactions } from '../../core/transactions';
import { MerchantMark } from '../../shared/category-picker';
import { Icon } from '../../shared/icon';
import { CategoryPill, TagPill } from '../../shared/pills';
import {
  ACTION_ICONS,
  ACTION_LABELS,
  FIELD_ICONS,
  FIELD_LABELS,
  OPERATOR_LABELS,
  type Rule,
  type RuleCondition,
  type RuleOptions,
  VALUELESS,
  optionLabel,
} from './model';

/** A value shown inside a rule sentence: an app pill when it is a category, tag or merchant. */
export type SentenceValue =
  | { kind: 'category'; category: CategoryRef }
  | { kind: 'tags'; tags: Tag[] }
  | { kind: 'merchant'; name: string; logo: string | null }
  | { kind: 'text'; text: string; quoted: boolean }
  | { kind: 'none' };

interface ConditionView {
  key: string;
  field: string;
  icon: string;
  operator: string;
  value: SentenceValue;
}

interface Part {
  group: boolean;
  joiner: string;
  items: ConditionView[];
}


/** Resolves ids in rule values to the family's categories, tags, merchants and accounts. */
@Component({
  selector: 'relay-rule-value',
  imports: [CategoryPill, TagPill, MerchantMark],
  host: { class: 'rule-value' },
  styles: `
    :host { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; min-width: 0; }
    .merchant { display: inline-flex; align-items: center; gap: 6px; font-weight: var(--font-weight-medium); }
    .merchant relay-merchant-mark { width: 20px; height: 20px; font-size: 10px; }
    .text { font-weight: var(--font-weight-medium); color: var(--text-primary); overflow-wrap: anywhere; }
    .pill { font-size: 13px; padding: 2px 8px; }
  `,
  template: `
    @switch (value().kind) {
      @case ('category') { <relay-category-pill [category]="$any(value()).category" /> }
      @case ('tags') {
        @for (tag of $any(value()).tags; track tag.id) {
          <relay-tag-pill [tag]="tag" />
        }
      }
      @case ('merchant') {
        <span class="merchant"><relay-merchant-mark [name]="$any(value()).name" [logo]="$any(value()).logo" />{{ $any(value()).name }}</span>
      }
      @case ('text') {
        <span class="text">{{ $any(value()).quoted ? '«' + $any(value()).text + '»' : $any(value()).text }}</span>
      }
    }
  `,
})
export class RuleValue {
  readonly value = input.required<SentenceValue>();
}

/**
 * A rule read as a sentence: "Si descripción contiene «Mercadona» y (…) →
 * Poner la categoría [Supermercado]", with app pills for categories, tags and
 * merchants. Compact mode shows the first conditions and actions only.
 */
@Component({
  selector: 'relay-rule-sentence',
  imports: [NgTemplateOutlet, Icon, RuleValue],
  styles: `
    :host { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .line { display: grid; grid-template-columns: 74px minmax(0, 1fr); align-items: start; gap: 10px; }
    .kw { display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: 6px;
      font-family: var(--font-mono); font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em; }
    .kw--if { color: var(--color-indigo-500); background-color: color-mix(in oklab, var(--color-indigo-500) 12%, transparent); }
    .kw--then { color: var(--color-green-600); background-color: color-mix(in oklab, var(--color-green-500) 13%, transparent); }
    :host-context([data-theme='dark']) .kw--then { color: var(--color-green-400); }
    .kw--for { color: var(--text-secondary); background-color: var(--color-surface-inset); }
    .flow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
    .chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; min-height: 28px; padding: 3px 10px; border-radius: 8px; font-size: 13px;
      color: var(--text-secondary); background-color: var(--color-container); box-shadow: inset 0 0 0 1px var(--border-primary); }
    .chip relay-icon { flex-shrink: 0; font-size: 14px; color: var(--text-subdued); }
    .chip .field { color: var(--text-primary); font-weight: var(--font-weight-medium); }
    .chip--action { color: var(--text-primary); background-color: color-mix(in oklab, var(--color-green-500) 7%, var(--color-container));
      box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--color-green-500) 28%, transparent); }
    .chip--action relay-icon { color: var(--color-green-600); }
    .group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 4px 6px; border-radius: 10px;
      border: 1px dashed color-mix(in oklab, var(--color-indigo-500) 45%, transparent);
      background-color: color-mix(in oklab, var(--color-indigo-500) 5%, transparent); }
    .joiner { font-size: 12px; font-weight: var(--font-weight-semibold); text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-subdued); }
    .joiner--or { color: var(--color-indigo-500); }
    .more { font-size: 12px; font-weight: var(--font-weight-medium); color: var(--text-secondary); }
    .any { font-size: 13px; color: var(--text-secondary); font-style: italic; }
    @media (max-width: 560px) { .line { grid-template-columns: minmax(0, 1fr); gap: 4px; } .kw { justify-self: start; } }
  `,
  template: `
    <div class="line">
      <span class="kw kw--if">SI</span>
      <div class="flow">
        @for (part of shownParts(); track $index; let first = $first) {
          @if (!first) {
            <span class="joiner">y</span>
          }
          @if (part.group) {
            <span class="group">
              @for (item of part.items; track item.key; let firstSub = $first) {
                @if (!firstSub) {
                  <span class="joiner" [class.joiner--or]="part.joiner === 'o'">{{ part.joiner }}</span>
                }
                <ng-container *ngTemplateOutlet="conditionChip; context: { $implicit: item }" />
              }
            </span>
          } @else {
            <ng-container *ngTemplateOutlet="conditionChip; context: { $implicit: part.items[0] }" />
          }
        } @empty {
          <span class="any">cualquier movimiento</span>
        }
        @if (hiddenConditions()) {
          <span class="more">+{{ hiddenConditions() }} más</span>
        }
      </div>
    </div>
    <div class="line">
      <span class="kw kw--then">ENTONCES</span>
      <div class="flow">
        @for (action of shownActions(); track $index) {
          <span class="chip chip--action">
            <relay-icon [name]="action.icon" />
            <span>{{ action.label }}</span>
            @if (action.value.kind !== 'none') {
              <relay-rule-value [value]="action.value" />
            }
          </span>
        }
        @if (hiddenActions()) {
          <span class="more">+{{ hiddenActions() }} más</span>
        }
      </div>
    </div>
    @if (!compact() || rule().effective_date) {
      <div class="line">
        <span class="kw kw--for">PARA</span>
        <div class="flow"><span class="chip"><relay-icon name="calendar" />{{ scope() }}</span></div>
      </div>
    }

    <ng-template #conditionChip let-item>
      <span class="chip">
        <relay-icon [name]="item.icon" />
        <span class="field">{{ item.field }}</span>
        <span>{{ item.operator }}</span>
        @if (item.value.kind !== 'none') {
          <relay-rule-value [value]="item.value" />
        }
      </span>
    </ng-template>
  `,
})
export class RuleSentence {
  private readonly tx = inject(Transactions);
  private readonly finance = inject(Finance);
  readonly rule = input.required<Pick<Rule, 'conditions' | 'actions' | 'effective_date'>>();
  readonly options = input<RuleOptions | null>(null);
  /** Show at most two conditions and two actions. */
  readonly compact = input(false);

  private readonly parts = computed<Part[]>(() =>
    this.rule().conditions.map((condition) =>
      condition.condition_type === 'compound'
        ? {
            group: true,
            joiner: OPERATOR_LABELS[condition.operator] ?? condition.operator,
            items: condition.sub_conditions.map((sub) => this.view(sub)),
          }
        : { group: false, joiner: '', items: [this.view(condition)] },
    ),
  );
  protected readonly shownParts = computed(() => (this.compact() ? this.parts().slice(0, 2) : this.parts()));
  protected readonly hiddenConditions = computed(() => this.parts().length - this.shownParts().length);

  private readonly actions = computed(() =>
    this.rule().actions.map((action) => ({
      icon: ACTION_ICONS[action.action_type] ?? 'workflow',
      label: ACTION_LABELS[action.action_type] ?? this.options()?.actions.find((item) => item.key === action.action_type)?.label ?? action.action_type,
      value: action.value ? this.resolve(action.action_type, action.value) : ({ kind: 'none' } as SentenceValue),
    })),
  );
  protected readonly shownActions = computed(() => (this.compact() ? this.actions().slice(0, 2) : this.actions()));
  protected readonly hiddenActions = computed(() => this.actions().length - this.shownActions().length);

  protected readonly scope = computed(() => {
    const date = this.rule().effective_date;
    if (!date) return 'Todos los movimientos, pasados y futuros';
    const [year, month, day] = date.split('-').map(Number);
    const label = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(year, month - 1, day));
    return `Movimientos desde el ${label}`;
  });

  private view(condition: RuleCondition): ConditionView {
    return {
      key: `${condition.condition_type}:${condition.operator}:${condition.value}`,
      field: FIELD_LABELS[condition.condition_type] ?? condition.condition_type,
      icon: FIELD_ICONS[condition.condition_type] ?? 'list-filter',
      operator: OPERATOR_LABELS[condition.operator] ?? condition.operator,
      value: VALUELESS.has(condition.operator) || condition.value === null ? { kind: 'none' } : this.resolve(condition.condition_type, condition.value),
    };
  }

  /** Turns a stored value (often an id) into something people recognise. */
  private resolve(key: string, value: string): SentenceValue {
    if (key === 'transaction_category' || key === 'set_transaction_category') {
      const category = this.tx.categories().find((item) => item.id === value);
      if (category) return { kind: 'category', category };
    }
    if (key === 'transaction_tag' || key === 'set_transaction_tags') {
      const ids = value.split(',').map((id) => id.trim());
      const tags = this.tx.tags().filter((tag) => ids.includes(tag.id));
      if (tags.length) return { kind: 'tags', tags };
    }
    if (key === 'transaction_merchant' || key === 'set_transaction_merchant') {
      const merchant = this.tx.merchants().find((item) => item.id === value);
      if (merchant) return { kind: 'merchant', name: merchant.name, logo: merchant.logo_url };
    }
    if (key === 'transaction_account' || key === 'set_as_transfer_or_payment') {
      const account = this.finance.allAccounts().find((item) => item.id === value);
      if (account) return { kind: 'text', text: account.name, quoted: false };
    }
    const optionSets = [...(this.options()?.conditions ?? []), ...(this.options()?.actions ?? [])];
    const known = optionSets.find((item) => item.key === key)?.options?.find((option) => option[1] === value);
    if (known) return { kind: 'text', text: optionLabel(key, value, known[0]), quoted: false };
    if (key === 'transaction_type') return { kind: 'text', text: optionLabel(key, value, value), quoted: false };
    if (key === 'transaction_amount') return { kind: 'text', text: Number(value).toLocaleString('es-ES', { maximumFractionDigits: 2 }), quoted: false };
    return { kind: 'text', text: value, quoted: true };
  }
}
