import { formatMoney, minorUnits } from '../../core/format';

/** How the report's sections write amounts and percentages (decimal strings from the server). */

export function amount(value: string | null | undefined, currency: string): string {
  return formatMoney(Math.round(Number(value ?? 0) * minorUnits(currency)), currency);
}

export function signedAmount(value: string | null | undefined, currency: string): string {
  return formatMoney(Math.round(Number(value ?? 0) * minorUnits(currency)), currency, { sign: true });
}

export function money(value: { amount: string; currency: string }): string {
  return amount(value.amount, value.currency);
}

export function signedMoney(value: { amount: string; currency: string }): string {
  return signedAmount(value.amount, value.currency);
}

export function percent(value: string): string {
  return `${Number(value).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
}
