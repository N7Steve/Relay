import type { QueryParams } from './api';
import { minorUnits } from './format';
import type { Category, Transaction, Transactions } from './transactions';

export type CsvFormat = 'excel' | 'standard';

export const CSV_FORMATS: { value: CsvFormat; label: string; hint: string }[] = [
  { value: 'excel', label: 'Excel en español', hint: 'Punto y coma y coma decimal: se abre bien en Excel o Numbers en español.' },
  { value: 'standard', label: 'Estándar', hint: 'Coma y punto decimal: para hojas de cálculo en inglés, scripts u otras aplicaciones.' },
];

const SEPARATOR: Record<CsvFormat, string> = { excel: ';', standard: ',' };
const DECIMAL: Record<CsvFormat, string> = { excel: ',', standard: '.' };

export const CSV_HEADERS = [
  'Fecha',
  'Cuenta',
  'Concepto',
  'Comercio',
  'Categoría',
  'Subcategoría',
  'Etiquetas',
  'Tipo',
  'Importe',
  'Moneda',
  'Cuenta contraria',
  'Notas',
  'Excluida',
];

/** One cell: quoted when needed, and a leading formula character neutralised (CSV injection). */
function cell(value: string, separator: string): string {
  let text = value;
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d/.test(text)) text = `'${text}`;
  return /["\r\n]/.test(text) || text.includes(separator) ? `"${text.replace(/"/g, '""')}"` : text;
}

function amount(cents: number, currency: string, decimal: string): string {
  const factor = minorUnits(currency);
  return (cents / factor).toFixed(Math.round(Math.log10(factor))).replace('.', decimal);
}

function typeLabel(transaction: Transaction): string {
  if (transaction.transfer) return 'Transferencia';
  return transaction.classification === 'income' ? 'Ingreso' : 'Gasto';
}

/**
 * Transactions as a CSV file (with BOM for Excel): one row each, signed amounts as the
 * app shows them (income positive, expenses negative), category and subcategory apart.
 */
export function transactionsCsv(transactions: readonly Transaction[], categories: readonly Category[], format: CsvFormat = 'excel'): string {
  const separator = SEPARATOR[format];
  const decimal = DECIMAL[format];
  const byId = new Map(categories.map((category) => [category.id, category]));
  const lines = [CSV_HEADERS.map((header) => cell(header, separator)).join(separator)];
  for (const transaction of transactions) {
    const category = transaction.category ? byId.get(transaction.category.id) : undefined;
    const parent = category?.parent?.name;
    const values = [
      transaction.date,
      transaction.account.name,
      transaction.name,
      transaction.merchant?.name ?? '',
      parent ?? transaction.category?.name ?? '',
      parent ? (transaction.category?.name ?? '') : '',
      transaction.tags.map((tag) => tag.name).join(', '),
      typeLabel(transaction),
      amount(transaction.signed_amount_cents, transaction.currency, decimal),
      transaction.currency,
      transaction.transfer?.other_account?.name ?? '',
      transaction.notes ?? '',
      transaction.excluded ? 'Sí' : 'No',
    ];
    lines.push(values.map((value) => cell(value, separator)).join(separator));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

/**
 * Every transaction matching `query`, newest first: the first page tells how many there are,
 * the rest load a few at a time. `progress` receives loaded and total counts.
 */
export async function fetchAllTransactions(
  tx: Transactions,
  query: QueryParams,
  progress: (loaded: number, total: number) => void = () => undefined,
): Promise<Transaction[]> {
  const perPage = 100;
  const first = await tx.list(query, 1, perPage);
  const pages: Transaction[][] = [first.items];
  let loaded = first.items.length;
  progress(loaded, first.totalCount);
  const remaining = Array.from({ length: Math.max(0, first.totalPages - 1) }, (_, index) => index + 2);
  const workers = Array.from({ length: Math.min(4, remaining.length) }, async () => {
    for (let page = remaining.shift(); page !== undefined; page = remaining.shift()) {
      const result = await tx.list(query, page, perPage);
      pages[page - 1] = result.items;
      loaded += result.items.length;
      progress(loaded, first.totalCount);
    }
  });
  await Promise.all(workers);
  return pages.flat();
}

/** Saves text as a file through a temporary link. */
export function saveFile(filename: string, content: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
