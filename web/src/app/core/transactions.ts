import { Injectable, inject, signal } from '@angular/core';
import { Api, type QueryParams } from './api';

export interface CategoryRef {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
}

export interface Category extends CategoryRef {
  parent: { id: string; name: string } | null;
  subcategories_count: number;
}

export interface Merchant {
  id: string;
  name: string;
  logo_url: string | null;
}

export interface Tag {
  id: string;
  name: string;
  color: string | null;
}

export type EditableField =
  | 'notes'
  | 'tag_ids'
  | 'merchant_id'
  | 'category_id'
  | 'name'
  | 'date'
  | 'amount'
  | 'shared_expense'
  /** «Más opciones», set with update_transaction. */
  | 'excluded'
  | 'import_protected'
  | 'forecast_behavior';

/**
 * Who owns a movement and keeps it closed (Transaction::EditPolicy): a loan's contract (its instalment, interest
 * and prepayments), Agenda (a confirmed occurrence) or Relay's naming of a household contribution.
 */
export type LockedBy = 'loan_contract' | 'scheduled' | 'household_contribution';

export interface Transaction {
  id: string;
  date: string;
  amount: string;
  amount_cents: number;
  /** Positive for income, negative for expenses. */
  signed_amount_cents: number;
  currency: string;
  name: string;
  notes: string | null;
  classification: 'income' | 'expense';
  kind: string;
  /** Managed-portfolio operation (read-only classification); valuations are value adjustments. */
  native_operation?: 'valuation' | 'contribution' | 'withdrawal' | 'transfer' | null;
  /** Managed valuation: the portfolio value it records (decimal string); null for historical ones. */
  investment_value_target?: string | null;
  excluded: boolean;
  shared_expense: boolean;
  editable_fields: EditableField[];
  /** Whether the caller may delete it; a loan's or Agenda's movement is undone where it was made. */
  deletable?: boolean;
  locked_by?: LockedBy | null;
  household_contribution?: boolean;
  /** The account's latest consolidation when it covers this movement; editing stays possible but affects it. */
  consolidated_through?: string | null;
  account: { id: string; name: string; account_type: string };
  category: CategoryRef | null;
  merchant: { id: string; name: string; logo_url: string | null } | null;
  tags: Tag[];
  transfer: {
    id: string;
    amount: string;
    currency: string;
    other_account?: { id: string; name: string; account_type: string };
  } | null;
  /** The member behind the movement: a household contributor (the caller included) or a partner's side of a transfer. */
  counterparty_owner: { id: string; name: string; initials: string; avatar_key?: string | null } | null;
  /** The other side is a household account (a contribution sent to it, or money it paid out). */
  counterparty_household?: boolean;
}

export interface Page<T> {
  items: T[];
  page: number;
  totalPages: number;
  totalCount: number;
}

interface TransactionPage {
  transactions: Transaction[];
  pagination: { page: number; total_pages: number; total_count: number };
}

export interface TransactionChanges {
  name?: string;
  date?: string;
  amount?: string;
  nature?: 'income' | 'expense';
  notes?: string | null;
  category_id?: string | null;
  merchant_id?: string | null;
  tag_ids?: string[];
}

export interface NewTransaction extends TransactionChanges {
  account_id: string;
  currency: string;
  name: string;
  date: string;
  amount: string;
  nature: 'income' | 'expense';
}

/** Fields bulk_update_transactions changes on every selected movement. */
export type BulkAttributes = Pick<TransactionChanges, 'name' | 'date' | 'notes' | 'category_id' | 'merchant_id' | 'tag_ids'>;

/** A movement as the /api/v1/actions operations return it (Api::DailyOperations#entry_json). */
export interface LedgerEntry {
  /** Entry id (classic URLs); operations take `transaction_id`. */
  id: string;
  transaction_id: string;
  account_id: string;
  account_name: string | null;
  name: string;
  date: string;
  /** Ledger sign: positive leaves the account, negative comes in. */
  amount: string;
  currency: string;
  notes: string | null;
  excluded: boolean;
  parent_entry_id: string | null;
}

export interface BulkDeletePreview {
  preview_token: string;
  movement_count: number;
  transfer_count: number;
  movements: LedgerEntry[];
}

export interface TransferMatchCandidates {
  transaction_id: string;
  /** Which leg the movement is: `outflow` money leaves its account. */
  direction: 'outflow' | 'inflow';
  candidates: LedgerEntry[];
}

/** One part of a split, with the ledger sign of its parent. */
export interface SplitPart {
  name: string;
  amount: string;
  category_id?: string | null;
}

/** Most ids one /api/v1/actions bulk operation accepts. */
export const BULK_LIMIT = 100;

/**
 * A split parent: writable (name) but its amount and date belong to the
 * split editor, so the API leaves them out of `editable_fields`.
 */
export function isSplitParent(transaction: Pick<Transaction, 'transfer' | 'native_operation' | 'editable_fields'>): boolean {
  return (
    !transaction.transfer &&
    !transaction.native_operation &&
    transaction.editable_fields.includes('name') &&
    !transaction.editable_fields.includes('date')
  );
}

const PAGE_SIZE = 50;

/** Transactions and the family references used to edit them. */
@Injectable({ providedIn: 'root' })
export class Transactions {
  private readonly api = inject(Api);
  readonly categories = signal<Category[]>([]);
  readonly tags = signal<Tag[]>([]);
  readonly merchants = signal<Merchant[]>([]);
  /** Bumped after every change so open lists and balances can refresh. */
  readonly revision = signal(0);
  private references: Promise<void> | null = null;

  /** One page of GET /api/v1/transactions; `query` comes from `filtersToQuery` (or is empty for the latest). */
  async list(query: QueryParams, page: number, perPage = PAGE_SIZE): Promise<Page<Transaction>> {
    const result = await this.api.get<TransactionPage>('/transactions', { ...query, page, per_page: perPage });
    return {
      items: result.transactions,
      page: result.pagination.page,
      totalPages: result.pagination.total_pages,
      totalCount: result.pagination.total_count,
    };
  }

  get(id: string): Promise<Transaction> {
    return this.api.get<Transaction>(`/transactions/${id}`);
  }

  async update(id: string, changes: TransactionChanges): Promise<Transaction> {
    const updated = await this.api.patch<Transaction>(`/transactions/${id}`, { transaction: changes });
    this.revision.update((value) => value + 1);
    return updated;
  }

  async create(transaction: NewTransaction): Promise<Transaction> {
    const created = await this.api.post<Transaction>('/transactions', { transaction });
    this.revision.update((value) => value + 1);
    return created;
  }

  async remove(id: string): Promise<void> {
    await this.api.delete(`/transactions/${id}`);
    this.revision.update((value) => value + 1);
  }

  /** Same attributes on many movements (bulk_update_transactions), in batches the API accepts. */
  async bulkUpdate(ids: readonly string[], attributes: BulkAttributes): Promise<number> {
    let updated = 0;
    try {
      for (let start = 0; start < ids.length; start += BULK_LIMIT) {
        const result = await this.api.write<{ updated: number }>('bulk_update_transactions', {
          transaction_ids: ids.slice(start, start + BULK_LIMIT),
          attributes,
        });
        updated += result.updated;
      }
    } finally {
      if (updated) this.revision.update((value) => value + 1);
    }
    return updated;
  }

  /** What deleting these movements takes with it (transfer legs, split parts) and the token to do it. */
  previewBulkDelete(ids: readonly string[]): Promise<BulkDeletePreview> {
    return this.api.action<BulkDeletePreview>('preview_bulk_delete_transactions', { transaction_ids: [...ids] });
  }

  async bulkDelete(ids: readonly string[], previewToken: string): Promise<{ deleted_movements: number; deleted_transfers: number }> {
    const result = await this.api.write<{ deleted_movements: number; deleted_transfers: number }>('bulk_delete_transactions', {
      transaction_ids: [...ids],
      preview_token: previewToken,
    });
    this.revision.update((value) => value + 1);
    return result;
  }

  /** Splits a movement in parts whose ledger amounts add up to it (split_transaction). */
  async split(id: string, parts: readonly SplitPart[]): Promise<void> {
    await this.api.write('split_transaction', { transaction_id: id, splits: parts.map((part) => ({ ...part })) });
    this.revision.update((value) => value + 1);
  }

  async unsplit(id: string): Promise<void> {
    await this.api.write('unsplit_transaction', { transaction_id: id });
    this.revision.update((value) => value + 1);
  }

  /** Movements in other writable accounts that can pair with this one as a transfer. */
  transferMatchCandidates(id: string): Promise<TransferMatchCandidates> {
    return this.api.action<TransferMatchCandidates>('get_transfer_match_candidates', { transaction_id: id });
  }

  async matchTransfer(outflowId: string, inflowId: string): Promise<void> {
    await this.api.write('match_transfer', { outflow_transaction_id: outflowId, inflow_transaction_id: inflowId });
    this.revision.update((value) => value + 1);
  }

  async convertToTrade(id: string, securityId: string, quantity: string, price: string): Promise<void> {
    await this.api.write('convert_transaction_to_trade', { transaction_id: id, security_id: securityId, quantity, price });
    this.revision.update((value) => value + 1);
  }

  /** A household merchant with just a name; added to `merchants` so pickers offer it at once. */
  async createMerchant(name: string): Promise<Merchant> {
    const created = await this.api.post<Merchant>('/merchants', { merchant: { name } });
    const merchant = { id: created.id, name: created.name, logo_url: created.logo_url ?? null };
    this.merchants.update((merchants) => [...merchants.filter((item) => item.id !== merchant.id), merchant]);
    return merchant;
  }

  /** Categories and tags, loaded once per session. */
  loadReferences(): Promise<void> {
    this.references ??= Promise.all([
      this.loadCategories(),
      this.api.get<Tag[]>('/tags'),
      this.api.get<Merchant[]>('/merchants'),
    ])
      .then(([categories, tags, merchants]) => {
        this.categories.set(categories);
        this.tags.set(tags);
        this.merchants.set(merchants);
      })
      .catch((err: unknown) => {
        this.references = null;
        throw err;
      });
    return this.references;
  }

  private async loadCategories(): Promise<Category[]> {
    const all: Category[] = [];
    for (let page = 1; ; page++) {
      const result = await this.api.get<{
        categories: Category[];
        pagination: { total_pages: number };
      }>('/categories', { page, per_page: 100 });
      all.push(...result.categories);
      if (page >= result.pagination.total_pages) return all;
    }
  }
}

/** Categories as a flat list with subcategories right after their parent. */
export function categoryOptions(categories: readonly Category[]): { category: Category; depth: number }[] {
  const children = new Map<string, Category[]>();
  for (const category of categories) {
    if (!category.parent) continue;
    children.set(category.parent.id, [...(children.get(category.parent.id) ?? []), category]);
  }
  const options: { category: Category; depth: number }[] = [];
  for (const category of categories) {
    if (category.parent) continue;
    options.push({ category, depth: 0 });
    for (const child of children.get(category.id) ?? []) options.push({ category: child, depth: 1 });
  }
  // Subcategories whose parent is not visible still appear.
  const listed = new Set(options.map((option) => option.category.id));
  for (const category of categories) {
    if (!listed.has(category.id)) options.push({ category, depth: 0 });
  }
  return options;
}

export interface DayGroup {
  date: string;
  transactions: Transaction[];
  /** Net movement of the day per currency, in minor units. */
  totals: { currency: string; cents: number }[];
}

/** Groups transactions (already newest first) by day. */
export function groupByDay(transactions: readonly Transaction[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const transaction of transactions) {
    let group = groups.at(-1);
    if (!group || group.date !== transaction.date) {
      group = { date: transaction.date, transactions: [], totals: [] };
      groups.push(group);
    }
    group.transactions.push(transaction);
    if (transaction.transfer || transaction.excluded) continue;
    let total = group.totals.find((item) => item.currency === transaction.currency);
    if (!total) {
      total = { currency: transaction.currency, cents: 0 };
      group.totals.push(total);
    }
    total.cents += transaction.signed_amount_cents;
  }
  return groups;
}
