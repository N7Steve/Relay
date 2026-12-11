import { Component, computed, input } from '@angular/core';
import type { CategoryRef, Tag, Transaction } from '../core/transactions';
import { Icon } from './icon';
import { UserAvatar, userAvatarUrl } from './user-avatar';

const UNCATEGORIZED = { name: 'Sin categoría', color: '#737373', icon: 'circle-dashed' };
const TRANSFER = { name: 'Transferencia', color: '#444CE7', icon: 'arrow-right-left' };
/** The household account on the other side of a movement (its sending or receiving member account). */
const HOUSEHOLD = { color: 'var(--color-blue-500)', icon: 'house' };
/** Managed-portfolio operations: a fixed classification instead of a category (classic investment_values.operations). */
const OPERATIONS: Record<string, { name: string; color: string; icon: string }> = {
  valuation: { name: 'Valoración', color: 'var(--color-blue-500)', icon: 'chart-line' },
  contribution: { name: 'Aportación', color: 'var(--color-blue-500)', icon: 'arrow-right-left' },
  withdrawal: { name: 'Retirada', color: 'var(--color-blue-500)', icon: 'arrow-right-left' },
  transfer: { name: 'Traspaso entre carteras', color: 'var(--color-blue-500)', icon: 'arrow-right-left' },
  /** Interest a contract-managed loan posts to its own account (classic loans.interest_ledger.pill). */
  loan_interest: { name: 'Intereses', color: 'var(--color-warning)', icon: 'percent' },
  /** A member's contribution to a household account (classic households.contribution_badge). */
  household_contribution: { name: 'Aportación al hogar', color: 'var(--color-blue-500)', icon: 'house' },
};

/** The fixed classification a movement shows instead of a category, if any. */
export function operationOf(transaction: Pick<Transaction, 'native_operation' | 'kind' | 'locked_by' | 'household_contribution'>): string | null {
  if (transaction.native_operation) return transaction.native_operation;
  if (transaction.kind === 'loan_interest') return 'loan_interest';
  if (transaction.household_contribution ?? (transaction.locked_by === 'household_contribution')) return 'household_contribution';
  return null;
}

/** Valuation avatar: up, down or flat by the change it records (classic investment_value_icon). */
export function valuationLook(signedCents: number): { icon: string; tone: string; label: string } {
  if (signedCents > 0) return { icon: 'trending-up', tone: 'var(--amount-in)', label: 'Subida del valor de la cartera' };
  if (signedCents < 0) return { icon: 'trending-down', tone: 'var(--amount-out)', label: 'Bajada del valor de la cartera' };
  return { icon: 'minus', tone: '#737373', label: 'Valor de la cartera sin cambios' };
}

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
  readonly operation = input<string | null | undefined>(null);
  protected readonly look = computed(() => {
    const operation = OPERATIONS[this.operation() ?? ''];
    if (operation) return operation;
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
 * the category icon tinted with its colour. A movement with a member behind it
 * (counterparty_owner: a household contributor or a partner's transfer) shows
 * that member's photo, or their initials without one. The sending side of a
 * movement to or from a household account shows the house instead.
 */
@Component({
  selector: 'relay-transaction-avatar',
  imports: [Icon, UserAvatar],
  host: { class: 'tx-avatar', '[style.--tone]': 'tone()' },
  template: `
    @if (logo(); as url) {
      <img [src]="url" alt="" loading="lazy" />
    } @else if (member(); as owner) {
      <relay-user-avatar [src]="owner.photo" [initials]="owner.initials" />
    } @else {
      <relay-icon [name]="icon()" />
    }
  `,
})
export class TransactionAvatar {
  readonly transaction = input.required<Transaction>();
  protected readonly logo = computed(() => {
    const transaction = this.transaction();
    return transaction.transfer || transaction.counterparty_owner || transaction.native_operation === 'valuation' || transaction.kind === 'loan_interest'
      ? null
      : (transaction.merchant?.logo_url ?? null);
  });
  protected readonly member = computed(() => {
    const owner = this.transaction().counterparty_owner;
    return owner ? { photo: userAvatarUrl(owner.id, owner.avatar_key), initials: owner.initials } : null;
  });
  protected readonly tone = computed(() => {
    const transaction = this.transaction();
    if (transaction.native_operation === 'valuation') return valuationLook(transaction.signed_amount_cents).tone;
    if (transaction.kind === 'loan_interest') return OPERATIONS['loan_interest'].color;
    if (transaction.counterparty_household) return HOUSEHOLD.color;
    if (transaction.transfer) return TRANSFER.color;
    if (transaction.counterparty_owner) return '#737373';
    return transaction.category?.color || UNCATEGORIZED.color;
  });
  protected readonly icon = computed(() => {
    const transaction = this.transaction();
    if (transaction.native_operation === 'valuation') return valuationLook(transaction.signed_amount_cents).icon;
    if (transaction.kind === 'loan_interest') return OPERATIONS['loan_interest'].icon;
    if (transaction.counterparty_household) return HOUSEHOLD.icon;
    if (transaction.transfer) return TRANSFER.icon;
    return transaction.category?.icon || 'shapes';
  });
}
