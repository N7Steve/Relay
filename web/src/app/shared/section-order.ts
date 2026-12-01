import { type WritableSignal, computed } from '@angular/core';
import { storedSignal } from '../core/prefs';

/**
 * `primary` in its own order, plus every key of `reference` missing from it,
 * each placed right after its nearest predecessor in `reference` (or first).
 * With the defaults as reference it completes a saved order with new
 * sections; with the previous order it keeps sections that weren't shown in
 * place, like classic's keep_hidden_sections_in_order.
 */
export function mergeOrder<K extends string>(primary: readonly K[], reference: readonly K[]): K[] {
  const result = [...new Set(primary)];
  reference.forEach((key, index) => {
    if (result.includes(key)) return;
    const before = reference
      .slice(0, index)
      .reverse()
      .find((item) => result.includes(item));
    result.splice(before ? result.indexOf(before) + 1 : 0, 0, key);
  });
  return result;
}

/** A copy of `list` with the item at `from` moved to `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item);
  return next;
}

/**
 * Order and hidden sections of a page. The server preference is the source
 * of truth; this browser keeps a copy so the page renders in the user's order
 * at once, without the sections jumping when the preference arrives.
 */
export class SectionLayout<K extends string> {
  private readonly saved: WritableSignal<{ order: string[]; hidden: string[] }>;
  private readonly known: Set<string>;

  readonly order = computed(() =>
    mergeOrder(
      this.saved().order.filter((key): key is K => this.known.has(key)),
      this.defaults,
    ),
  );
  readonly hidden = computed(() => new Set(this.saved().hidden.filter((key) => this.known.has(key)) as K[]));

  constructor(
    cacheKey: string,
    readonly defaults: readonly K[],
  ) {
    this.known = new Set(defaults);
    this.saved = storedSignal(cacheKey, { order: [] as string[], hidden: [] as string[] });
  }

  apply(order: readonly string[], hidden: readonly string[] = []): void {
    const current = this.saved();
    if (sameList(current.order, order) && sameList(current.hidden, hidden)) return;
    this.saved.set({ order: [...order], hidden: [...hidden] });
  }

  isHidden(key: K): boolean {
    return this.hidden().has(key);
  }
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}
