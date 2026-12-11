import { formatMoney, minorUnits } from '../../core/format';
import { type PaymentType, toCents } from '../../core/planning';

/** How Agenda's parts show payment types and amounts. */

export const TYPE_TONES: Record<PaymentType, string> = {
  expense: 'var(--amount-out)',
  income: 'var(--amount-in)',
  transfer: 'var(--color-blue-500)',
  household_contribution: 'var(--color-violet-500)',
};

export const TYPE_ICONS: Record<PaymentType, string> = {
  expense: 'arrow-up-right',
  income: 'arrow-down-left',
  transfer: 'arrow-right-left',
  household_contribution: 'house',
};

export function totalsText(values: { amount: string; currency: string }[] | undefined): string {
  if (!values) return '—';
  return values.map((value) => formatMoney(toCents(value.amount, minorUnits(value.currency)), value.currency)).join(' + ');
}

export function decimalMoney(amount: number, currency: string, sign = false): string {
  return formatMoney(Math.round(amount * minorUnits(currency)), currency, { sign });
}
