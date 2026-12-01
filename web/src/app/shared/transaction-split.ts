import { minorUnits, normalizeAmount } from '../core/format';
import type { SplitPart, Transaction } from '../core/transactions';

/** One part being written in the split dialog: amounts as typed, always positive. */
export interface SplitDraft {
  name: string;
  amount: string;
  categoryId: string | null;
}

/** Minor units of a typed amount; null while it is empty or not a number yet. */
export function draftCents(amount: string, currency: string): number | null {
  if (!amount.trim()) return null;
  try {
    return Math.round(Number(normalizeAmount(amount)) * minorUnits(currency));
  } catch {
    return null;
  }
}

/** What is left to assign (negative when the parts add up to more than the movement). */
export function splitRemainder(parent: Pick<Transaction, 'amount_cents' | 'currency'>, drafts: readonly SplitDraft[]): number {
  return drafts.reduce((left, draft) => left - (draftCents(draft.amount, parent.currency) ?? 0), parent.amount_cents);
}

/** Two parts to start from: the movement itself and an empty one. */
export function initialDrafts(parent: Pick<Transaction, 'name' | 'amount_cents' | 'currency' | 'category'>): SplitDraft[] {
  const units = minorUnits(parent.currency);
  const digits = Math.round(Math.log10(units));
  return [
    { name: parent.name, amount: (parent.amount_cents / units).toFixed(digits).replace('.', ','), categoryId: parent.category?.id ?? null },
    { name: '', amount: '', categoryId: null },
  ];
}

/**
 * The parts split_transaction takes: at least two, each named and positive,
 * adding up exactly to the movement, in its ledger sign (an expense leaves
 * the account, so its parts are positive; an income's are negative).
 */
export function splitParts(parent: Pick<Transaction, 'amount_cents' | 'signed_amount_cents' | 'currency'>, drafts: readonly SplitDraft[]): SplitPart[] {
  if (drafts.length < 2) throw new Error('Divide el movimiento en al menos dos partes');
  const units = minorUnits(parent.currency);
  const digits = Math.round(Math.log10(units));
  const sign = parent.signed_amount_cents < 0 ? 1 : -1;
  let total = 0;
  const parts = drafts.map((draft, index) => {
    const name = draft.name.trim();
    if (!name) throw new Error(`Escribe una descripción para la parte ${index + 1}`);
    const cents = draftCents(draft.amount, parent.currency);
    if (cents === null || cents <= 0) throw new Error(`Escribe un importe mayor que cero en la parte ${index + 1}`);
    total += cents;
    return { name, amount: ((sign * cents) / units).toFixed(digits), category_id: draft.categoryId };
  });
  if (total !== parent.amount_cents) throw new Error('Las partes deben sumar el importe del movimiento');
  return parts;
}
