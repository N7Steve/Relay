import { Component, computed, input } from '@angular/core';
import type { CategoryRef, Tag, Transaction } from '../core/transactions';
import { Icon } from './icon';

const UNCATEGORIZED = { name: 'Sin categoría', color: '#737373', icon: 'circle-dashed' };
const TRANSFER = { name: 'Transferencia', color: '#444CE7', icon: 'arrow-right-left' };

/** Classic DS::Pill (soft): the colour at 10% behind, 20% border, full colour text. */
@Component({
  selector: 'relay-category-pill',
  imports: [Icon],
  host: { class: 'pill', '[style.--pill]': 'look().color', '[title]': 'look().name' },
  template: `<relay-icon [name]="look().icon" class="pill-icon" /><span class="pill-label">{{ look().name }}</span>`,
})
export class CategoryPill {
  readonly category = input<CategoryRef | null>(null);
  readonly transfer = input(false);
  protected readonly look = computed(() => {
    if (this.transfer()) return TRANSFER;
    const category = this.category();
    if (!category) return UNCATEGORIZED;
    return { name: category.name, color: category.color || '#737373', icon: category.icon || 'shapes' };
  });
}

@Component({
  selector: 'relay-tag-pill',
  host: { class: 'pill pill--tag', '[style.--pill]': "tag().color || '#737373'" },
  template: `<span class="pill-label">{{ tag().name }}</span>`,
})
export class TagPill {
  readonly tag = input.required<Tag>();
}

/**
 * Row avatar (36px), in the classic order: transfer icon, merchant logo, then
 * the category icon tinted with its colour.
 */
@Component({
  selector: 'relay-transaction-avatar',
  imports: [Icon],
  host: { class: 'tx-avatar', '[style.--tone]': 'tone()' },
  template: `
    @if (logo(); as url) {
      <img [src]="url" alt="" loading="lazy" />
    } @else if (initials(); as text) {
      <span class="tx-avatar-initials">{{ text }}</span>
    } @else {
      <relay-icon [name]="icon()" />
    }
  `,
})
export class TransactionAvatar {
  readonly transaction = input.required<Transaction>();
  protected readonly logo = computed(() => {
    const transaction = this.transaction();
    return transaction.transfer || transaction.counterparty_owner ? null : (transaction.merchant?.logo_url ?? null);
  });
  protected readonly initials = computed(() => this.transaction().counterparty_owner?.initials ?? null);
  protected readonly tone = computed(() => {
    const transaction = this.transaction();
    if (transaction.transfer) return TRANSFER.color;
    if (transaction.counterparty_owner) return '#737373';
    return transaction.category?.color || UNCATEGORIZED.color;
  });
  protected readonly icon = computed(() => {
    const transaction = this.transaction();
    if (transaction.transfer) return TRANSFER.icon;
    return transaction.category?.icon || 'shapes';
  });
}
