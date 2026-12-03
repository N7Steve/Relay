const LOCALE = 'es-ES';
const money = new Map<string, Intl.NumberFormat>();
const units = new Map<string, number>();

/** Minor units per currency unit (100 for EUR, 1 for JPY, 1000 for KWD). */
export function minorUnits(currency: string): number {
  let value = units.get(currency);
  if (value === undefined) {
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
    value = 10 ** (digits ?? 2);
    units.set(currency, value);
  }
  return value;
}

export function formatMoney(cents: number, currency: string, options: { sign?: boolean } = {}): string {
  const key = `${currency}:${options.sign ? 'sign' : ''}`;
  let format = money.get(key);
  if (!format) {
    format = new Intl.NumberFormat(LOCALE, {
      style: 'currency',
      currency,
      signDisplay: options.sign ? 'exceptZero' : 'auto',
    });
    money.set(key, format);
  }
  return format.format(cents / minorUnits(currency));
}

/** "2026-11-30" as a local calendar date (no timezone shift). */
export function parseDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function isoDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const dayFormat = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
const dayYearFormat = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const shortFormat = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });

/** "Hoy", "Ayer" or "lunes, 24 de noviembre" (with the year when it is not this one). */
export function dayLabel(value: string, today = new Date()): string {
  const date = parseDate(value);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((start.getTime() - date.getTime()) / 86_400_000);
  if (days === 0) return 'Hoy';
  if (days === 1) return 'Ayer';
  return (date.getFullYear() === today.getFullYear() ? dayFormat : dayYearFormat).format(date);
}

export function shortDate(value: string): string {
  return shortFormat.format(parseDate(value));
}

/** Minor units as a plain decimal string ("1234.5" style, no grouping). */
export function toDecimal(cents: number, currency: string): string {
  const units = minorUnits(currency);
  const digits = Math.round(Math.log10(units));
  return (Math.abs(cents) / units).toFixed(digits);
}

/** Accepts "1.234,56", "1234,56" or "1234.56" and returns "1234.56". */
export function normalizeAmount(value: string): string {
  let text = value.trim().replace(/\s|€|\$/g, '').replace(/^[-+]/, '');
  if (text.includes(',') && text.includes('.')) {
    text = text.lastIndexOf(',') > text.lastIndexOf('.') ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  } else if (text.includes(',')) {
    text = text.replace(',', '.');
  }
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error('Importe no válido');
  return text;
}
