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
  | 'shared_expense';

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
  counterparty_owner: { id: string; name: string; initials: string } | null;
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

export interface TransactionQuery {
  accountId?: string;
  search?: string;
  type?: 'income' | 'expense' | '';
  categoryId?: string;
  tagId?: string;
  startDate?: string;
  endDate?: string;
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

  async list(query: TransactionQuery, page: number): Promise<Page<Transaction>> {
    const params: QueryParams = {
      page,
      per_page: PAGE_SIZE,
      account_id: query.accountId,
      search: query.search?.trim(),
      type: query.type,
      category_id: query.categoryId,
      tag_ids: query.tagId,
      start_date: query.startDate,
      end_date: query.endDate,
    };
    const result = await this.api.get<TransactionPage>('/transactions', params);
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
