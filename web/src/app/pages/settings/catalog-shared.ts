import { Injectable, inject } from '@angular/core';
import { Api } from '../../core/api';
import { isoDate, minorUnits } from '../../core/format';
import { toCents } from '../../core/planning';

export const HEX = /^#[0-9a-fA-F]{6}$/;
export const NEUTRAL = '#737373';

// ── Usage over the last 12 months (reports), to give each item some context ──

export interface Usage {
  expense: number;
  income: number;
  count: number | null;
  /** Share of the family's expenses (categories) or of the biggest item (tags, merchants), 0–100. */
  weight: number;
}

interface ReportRow {
  category_id?: string | null;
  tag_id?: string | null;
  merchant_id?: string | null;
  amount: string;
  weight?: string | number;
  transactions_count?: number;
  /** Category report only: the row's subcategories (gross amounts). */
  subcategories?: { category_id: string; amount: string }[];
}

interface ReportBody {
  currency: string;
  expenses: ReportRow[];
  income: ReportRow[];
}

/** Adds up a report's expense and income rows by id. */
export function usageMap(report: ReportBody, key: 'category_id' | 'tag_id' | 'merchant_id'): Map<string, Usage> {
  const units = minorUnits(report.currency);
  const map = new Map<string, Usage>();
  const add = (row: ReportRow, side: 'expense' | 'income') => {
    const id = row[key];
    if (!id) return;
    const usage = map.get(id) ?? { expense: 0, income: 0, count: null, weight: 0 };
    usage[side] += toCents(row.amount, units);
    if (row.transactions_count !== undefined) usage.count = (usage.count ?? 0) + row.transactions_count;
    if (side === 'expense' && row.weight !== undefined) usage.weight = Number(row.weight);
    map.set(id, usage);
    for (const sub of row.subcategories ?? []) {
      const child = map.get(sub.category_id) ?? { expense: 0, income: 0, count: null, weight: 0 };
      child[side] += toCents(sub.amount, units);
      map.set(sub.category_id, child);
    }
  };
  for (const row of report.expenses) add(row, 'expense');
  for (const row of report.income) add(row, 'income');
  if (key !== 'category_id') {
    const max = Math.max(1, ...[...map.values()].map((usage) => usage.expense + usage.income));
    for (const usage of map.values()) usage.weight = ((usage.expense + usage.income) / max) * 100;
  }
  return map;
}

@Injectable({ providedIn: 'root' })
export class CatalogUsage {
  private readonly api = inject(Api);
  private readonly cache = new Map<string, Promise<{ currency: string; usage: Map<string, Usage> }>>();

  load(kind: 'category' | 'tag' | 'merchant'): Promise<{ currency: string; usage: Map<string, Usage> }> {
    let pending = this.cache.get(kind);
    if (!pending) {
      const end = new Date();
      const start = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate() + 1);
      const range = { start_date: isoDate(start), end_date: isoDate(end) };
      const operation = { category: 'get_category_report', tag: 'get_tag_report', merchant: 'get_merchant_report' }[kind];
      const args = kind === 'category' ? range : { ...range, limit: 100 };
      pending = this.api.action<ReportBody>(operation, args).then((report) => ({
        currency: report.currency,
        usage: usageMap(report, `${kind}_id` as 'category_id' | 'tag_id' | 'merchant_id'),
      }));
      pending.catch(() => this.cache.delete(kind));
      this.cache.set(kind, pending);
    }
    return pending;
  }

  /** Changes (merge, delete) move movements around: drop cached figures. */
  invalidate(): void {
    this.cache.clear();
  }
}

/** Styles shared by the three catalog sections (component styles only). */
export const CATALOG_STYLES = `
  .board { gap: 14px; }
  .toolbar-row { display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .toolbar-row .search { flex: 1 1 220px; max-width: 360px; }
  .filters { display: flex; gap: 6px; flex-wrap: wrap; }
  .filter { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border: 1px solid var(--border-secondary); border-radius: 999px;
    font-size: 13px; font-weight: var(--font-weight-medium); color: var(--text-secondary); background-color: transparent; cursor: pointer; }
  .filter b { font-weight: var(--font-weight-semibold); color: var(--text-subdued); }
  .filter[aria-pressed='true'] { color: var(--tone); border-color: color-mix(in oklab, var(--tone) 45%, transparent);
    background-color: color-mix(in oklab, var(--tone) 10%, transparent); }
  .filter[aria-pressed='true'] b { color: inherit; }
  .avatar { display: grid; place-items: center; flex-shrink: 0; width: 40px; height: 40px; border-radius: 999px; font-size: 19px;
    color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent);
    border: 1px solid color-mix(in oklab, var(--tone) 16%, transparent); }
  .avatar--lg { width: 56px; height: 56px; border-radius: 18px; font-size: 26px; }
  .hover-actions { display: flex; gap: 2px; opacity: 0; transition: opacity 120ms ease; }
  :is(.tile, .cat-row):hover .hover-actions, :is(.tile, .cat-row):focus-within .hover-actions { opacity: 1; }
  @media (hover: none) { .hover-actions { opacity: 1; } }
  .mini { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 8px; font-size: 15px;
    color: var(--text-secondary); background-color: transparent; cursor: pointer; }
  .mini:hover { color: var(--text-primary); background-color: var(--color-container-hover); }
  .mini--danger:hover { color: var(--color-red-500); background-color: color-mix(in oklab, var(--color-red-500) 10%, transparent); }
  .meter { display: block; height: 4px; overflow: hidden; border-radius: 999px; background-color: var(--color-surface-inset); }
  .meter > span { display: block; height: 100%; border-radius: inherit; background-color: var(--tone); }
  .usage { font-size: 12.5px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
  .usage strong { color: var(--text-primary); font-weight: var(--font-weight-semibold); }
  .empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 28px 12px; text-align: center; color: var(--text-secondary); }
  .empty-state relay-icon { font-size: 26px; color: var(--text-subdued); }
  /* Dialog content (txd look) */
  .dlg-hero { display: flex; align-items: center; gap: 16px; padding: 18px; border-radius: 16px;
    border: 1px solid color-mix(in oklab, var(--tone) 18%, transparent);
    background-color: color-mix(in oklab, var(--tone) 7%, var(--color-container));
    background-image: radial-gradient(120% 90% at 100% 0%, color-mix(in oklab, var(--tone) 16%, transparent), transparent 60%); }
  .dlg-hero-text { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .dlg-hero-text strong { font-size: 18px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dlg-hero-text small { font-size: 12.5px; color: var(--text-secondary); }
  .swatch-grid { display: grid; grid-template-columns: repeat(auto-fill, 30px); gap: 8px; align-items: center; }
  .swatch-big { width: 30px; height: 30px; padding: 0; border: 0; border-radius: 10px; cursor: pointer; background-color: var(--swatch);
    box-shadow: inset 0 0 0 1px color-mix(in oklab, black 12%, transparent); transition: transform 100ms ease; }
  .swatch-big:hover { transform: scale(1.08); }
  .swatch-big[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--color-container), 0 0 0 4px var(--swatch); }
  .custom-color { position: relative; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 10px; overflow: hidden;
    color: var(--text-secondary); background-color: var(--color-container); box-shadow: inset 0 0 0 1px var(--border-secondary); cursor: pointer; }
  .custom-color input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .hint { font-size: 12.5px; color: var(--text-secondary); }
  .check-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 6px; max-height: 280px; overflow-y: auto; }
  .check-item { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 6px 8px; border-radius: 10px; cursor: pointer;
    background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
  .check-item:has(input:checked) { box-shadow: 0 0 0 2px var(--color-indigo-500); }
  .check-item input { accent-color: var(--color-indigo-500); flex-shrink: 0; }
  .danger-text { font-size: 13.5px; line-height: 1.5; }
  .delete-left { margin-right: auto; }
  .txd-card .form-field { background-color: var(--color-container); }
`;

export function sortByName<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
