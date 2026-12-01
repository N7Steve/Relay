import { type BulkAttributes, type Category, type EditableField, type Merchant, type Tag, type Transaction, isSplitParent } from '../core/transactions';

/** What the selection bar can change on many movements at once. */
export type BulkField = Extract<EditableField, 'category_id' | 'merchant_id' | 'tag_ids' | 'notes' | 'date' | 'name'>;

/** How picked tags combine with the ones each movement already has. */
export type TagMode = 'add' | 'remove' | 'replace';

/**
 * bulk_update_transactions needs write access and leaves out transfers,
 * split parents and split parts (whose `editable_fields` are empty); the
 * field itself must also be editable on that row.
 */
export function canBulkEdit(transaction: Transaction, field: BulkField): boolean {
  return (
    !transaction.transfer &&
    !transaction.native_operation &&
    transaction.editable_fields.includes('name') &&
    !isSplitParent(transaction) &&
    transaction.editable_fields.includes(field)
  );
}

/**
 * bulk_delete_transactions needs write access to the movement (and to both
 * accounts of a transfer); split parts go through their parent, and a loan's
 * or Agenda's movements are undone where they were made (`deletable`).
 */
export function canBulkDelete(transaction: Transaction, canWrite: (accountId: string) => boolean = () => true): boolean {
  if (transaction.deletable === false) return false;
  if (transaction.deletable === undefined && !transaction.editable_fields.includes('name')) return false;
  const other = transaction.transfer?.other_account?.id;
  return !other || canWrite(other);
}

/** Splits rows into those a check accepts and those it skips. */
export function partition<T>(rows: readonly T[], accepts: (row: T) => boolean): { eligible: T[]; skipped: T[] } {
  const eligible: T[] = [];
  const skipped: T[] = [];
  for (const row of rows) (accepts(row) ? eligible : skipped).push(row);
  return { eligible, skipped };
}

/** The tags a movement ends up with. */
export function nextTagIds(current: readonly string[], picked: readonly string[], mode: TagMode): string[] {
  if (mode === 'replace') return [...new Set(picked)];
  if (mode === 'remove') return current.filter((id) => !picked.includes(id));
  return [...new Set([...current, ...picked])];
}

/**
 * bulk_update_transactions sets the same `tag_ids` on every movement, so
 * adding or removing tags is one call per resulting set. Movements whose
 * tags would not change are left out.
 */
export function tagUpdateGroups(rows: readonly Transaction[], picked: readonly string[], mode: TagMode): { tagIds: string[]; ids: string[] }[] {
  const groups = new Map<string, { tagIds: string[]; ids: string[] }>();
  for (const row of rows) {
    const current = row.tags.map((tag) => tag.id);
    const next = nextTagIds(current, picked, mode);
    if (sameIds(current, next)) continue;
    const key = [...next].sort().join(',');
    const group = groups.get(key) ?? { tagIds: next, ids: [] };
    group.ids.push(row.id);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');
}

/** Adds or removes ids from a selection. */
export function toggleIds(selected: ReadonlySet<string>, ids: readonly string[], on: boolean): Set<string> {
  const next = new Set(selected);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

/** Whether none, some or all of `ids` are selected (for a group checkbox). */
export function selectionState(selected: ReadonlySet<string>, ids: readonly string[]): 'none' | 'some' | 'all' {
  const count = ids.filter((id) => selected.has(id)).length;
  if (!count) return 'none';
  return count === ids.length ? 'all' : 'some';
}

/** A row as it reads after a bulk update, without asking the API again. */
export function applyBulkAttributes(
  transaction: Transaction,
  attributes: BulkAttributes,
  references: { categories: readonly Category[]; merchants: readonly Merchant[]; tags: readonly Tag[] },
): Transaction {
  const next: Transaction = { ...transaction };
  if (attributes.name !== undefined) next.name = attributes.name;
  if (attributes.date !== undefined) next.date = attributes.date;
  if (attributes.notes !== undefined) next.notes = attributes.notes || null;
  if (attributes.category_id !== undefined) {
    const category = references.categories.find((item) => item.id === attributes.category_id);
    next.category = category ? { id: category.id, name: category.name, color: category.color, icon: category.icon } : null;
  }
  if (attributes.merchant_id !== undefined) {
    const merchant = references.merchants.find((item) => item.id === attributes.merchant_id);
    next.merchant = merchant ? { id: merchant.id, name: merchant.name, logo_url: merchant.logo_url } : null;
  }
  if (attributes.tag_ids !== undefined) {
    const known = [...references.tags, ...transaction.tags];
    next.tags = attributes.tag_ids.flatMap((id) => known.find((tag) => tag.id === id) ?? []);
  }
  return next;
}

/** "3 movimientos" / "1 movimiento". */
export function movements(count: number): string {
  return `${count.toLocaleString('es-ES')} ${count === 1 ? 'movimiento' : 'movimientos'}`;
}
