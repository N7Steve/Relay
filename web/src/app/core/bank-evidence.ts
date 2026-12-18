import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import { dayLabel, formatMoney, isoDate, minorUnits } from './format';

/**
 * Bank evidence: the original movements a bank reported, kept apart from
 * Relay's ledger. Nothing here changes movements or balances; the pages only
 * consult the evidence and feed it (see Api::BankEvidenceOperations).
 */

export type EvidenceDirection = 'credit' | 'debit';

export interface BankEvidenceSyncSummary {
  id: string;
  status: string;
  created_at?: string;
  completed_at: string | null;
  failed_at?: string | null;
  failed: boolean;
  error: string | null;
  stats: {
    outcome?: string;
    authorization_required?: boolean;
    account_result?: {
      outcome?: string;
      received_count?: number;
      inserted_count?: number;
      duplicate_count?: number;
      balance_available?: boolean;
      http_status?: number;
      provider_error?: { error?: string; code?: string };
    } | null;
    overlapping?: boolean;
  } | null;
}

export interface BankEvidenceConnection {
  bank_item_id: string;
  bank_account_id: string;
  bank_account_name: string | null;
  iban: string | null;
  aspsp_name: string | null;
  country_code: string | null;
  status: string | null;
  session_valid: boolean;
  session_expired: boolean;
  needs_authorization: boolean;
  session_expires_at: string | null;
  sync_start_date: string | null;
  last_synced_at: string | null;
  syncing: boolean;
  external_access_enabled: boolean;
  can_manage_connection: boolean;
  latest_sync: BankEvidenceSyncSummary | null;
}

export function bankEvidenceRenewalRequired(connection: {
  session_valid: boolean;
  needs_authorization?: boolean;
  latest_sync?: { stats: { authorization_required?: unknown } | null } | null;
}): boolean {
  return !connection.session_valid || (connection.needs_authorization === true && connection.latest_sync?.stats?.authorization_required === true);
}

export interface EvidenceSource {
  id: string;
  name: string;
  institution_name: string | null;
  account_identifier: string | null;
  currency: string;
  archived: boolean;
  account_id: string | null;
  account_name: string | null;
  owner_id: string | null;
  last_ingested_at: string | null;
  created_at: string;
  records_count: number;
  first_booked_on: string | null;
  last_booked_on: string | null;
  batches_count?: number;
  latest_balance?: { amount: string; date: string | null; currency: string; origin: 'batch' | 'record' | 'provider' } | null;
  bank_connection?: BankEvidenceConnection | null;
  capabilities: { read: boolean; manage: boolean };
}

export function evidenceDisplayName(name?: string | null, accountName?: string | null, bankName?: string | null): string {
  const label = name?.trim();
  if (accountName && label && label.toLocaleLowerCase('es') === bankName?.trim().toLocaleLowerCase('es')) return accountName;
  return label || accountName || 'Cuenta bancaria';
}

export function evidenceSourceTitle(source: EvidenceSource): string {
  return evidenceDisplayName(source.name, source.account_name, source.bank_connection?.bank_account_name);
}

export interface EvidenceRecord {
  id: string;
  source_id: string;
  account_id: string | null;
  batch_id: string;
  booked_on: string;
  value_date: string | null;
  /** Absolute amount; `direction` says whether money came in or went out. */
  amount: string;
  direction: EvidenceDirection;
  /** Relay's ledger sign: positive = outflow, negative = inflow. */
  ledger_amount: string;
  currency: string;
  description: string | null;
  counterparty_name: string | null;
  counterparty_account: string | null;
  remittance_information: string | null;
  bank_reference: string | null;
  bank_transaction_code: string | null;
  merchant_category_code: string | null;
  balance_after: string | null;
  original_amount: string | null;
  original_currency: string | null;
  exchange_rate: string | null;
  /** Authorization the bank has not booked yet; the sync replaces it once booked or cancelled. */
  pending?: boolean;
  identity_key: string;
  content_digest: string;
  recorded_at: string;
}

export interface EvidenceBatch {
  id: string;
  source_id: string;
  channel: 'web' | 'api' | 'mcp' | 'system';
  credential_label: string | null;
  origin: string | null;
  submitted_by_id: string | null;
  submitted_by_name: string | null;
  period_start: string | null;
  period_end: string | null;
  first_booked_on: string | null;
  last_booked_on: string | null;
  balance_amount: string | null;
  balance_date: string | null;
  received_count: number;
  inserted_count: number;
  duplicate_count: number;
  differing_count: number;
  payload_sha256: string;
  created_at: string;
}

export interface EvidenceRecordDetail extends EvidenceRecord {
  raw: unknown;
  integrity: { content_digest_verified: boolean };
  batch: EvidenceBatch;
}

export interface EvidenceFilters {
  start_date?: string;
  end_date?: string;
  min_amount?: string;
  max_amount?: string;
  direction?: EvidenceDirection | '';
  search?: string;
  order?: 'desc' | 'asc';
}

/** One line of the canonical ingestion contract (all values as text, as the API expects). */
export interface EvidenceItem {
  booked_on: string;
  amount: string;
  direction: EvidenceDirection;
  [field: string]: unknown;
}

export interface Paged<T> {
  data: T[];
  pagination: { page: number; per_page: number; total_count: number; next_page: number | null };
}

export const CHANNEL_LABELS: Record<EvidenceBatch['channel'], string> = {
  web: 'Relay web',
  api: 'API',
  mcp: 'Agente (MCP)',
  system: 'Sistema',
};

/** The server refuses larger submissions (BankEvidence::Ingestion::MAX_ITEMS). */
export const MAX_BATCH_ITEMS = 500;

@Injectable({ providedIn: 'root' })
export class BankEvidenceApi {
  private readonly api = inject(Api);

  async sources(args: { account_id?: string; include_archived?: boolean } = {}): Promise<EvidenceSource[]> {
    const items: EvidenceSource[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.action<Paged<EvidenceSource>>('list_bank_evidence_sources', { ...args, page, per_page: 100 });
      items.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return items;
  }

  source(id: string): Promise<EvidenceSource> {
    return this.api.action('get_bank_evidence_source', { source_id: id });
  }

  search(sourceId: string, filters: EvidenceFilters, page: number, perPage = 50): Promise<Paged<EvidenceRecord>> {
    return this.api.action('search_bank_evidence', { source_id: sourceId, ...cleanFilters(filters), page, per_page: perPage });
  }

  record(id: string): Promise<EvidenceRecordDetail> {
    return this.api.action('get_bank_evidence_record', { record_id: id });
  }

  batches(sourceId: string, page = 1): Promise<Paged<EvidenceBatch>> {
    return this.api.action('list_bank_evidence_batches', { source_id: sourceId, page, per_page: 25 });
  }

  create(source: { name: string; currency?: string; institution_name?: string; account_identifier?: string; account_id?: string }): Promise<EvidenceSource> {
    return this.api.write('create_bank_evidence_source', source);
  }

  update(id: string, changes: Record<string, unknown>): Promise<EvidenceSource> {
    return this.api.write('update_bank_evidence_source', { source_id: id, ...changes });
  }

  remove(id: string): Promise<{ records_deleted: number }> {
    return this.api.write('delete_bank_evidence_source', { source_id: id });
  }

  ingest(id: string, items: EvidenceItem[], origin: string | null): Promise<EvidenceBatch> {
    return this.api.write('ingest_bank_evidence', { source_id: id, items, ...(origin ? { origin: origin.slice(0, 255) } : {}) });
  }

  syncSource(id: string): Promise<{ id: string; status: string }> {
    return this.api.write('sync_bank_evidence_source', { source_id: id });
  }
}

/** Filters without empty values, the search trimmed. */
export function cleanFilters(filters: EvidenceFilters): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) continue;
    result[key] = key === 'min_amount' || key === 'max_amount' ? normalizeDecimal(text, false) : text;
  }
  return result;
}

// ── File reading ───────────────────────────────────────────────

const TEXT_FIELDS = [
  'currency',
  'description',
  'counterparty_name',
  'counterparty_account',
  'remittance_information',
  'bank_reference',
  'bank_transaction_code',
  'merchant_category_code',
  'original_currency',
] as const;
const DECIMAL_FIELDS = ['balance_after', 'original_amount', 'exchange_rate'] as const;
export const CANONICAL_COLUMNS = ['booked_on', 'value_date', 'amount', 'direction', ...TEXT_FIELDS, ...DECIMAL_FIELDS];

export interface ParsedEvidence {
  items: EvidenceItem[];
  errors: string[];
}

/**
 * "1.234,56", "1234,56", "-1,234.56" or "45.10" as a plain decimal ("1234.56").
 * The rightmost separator is the decimal one. With `signed` false the sign is refused.
 */
export function normalizeDecimal(value: string, signed = true): string {
  let text = value.trim().replace(/[\s €$£]/g, '');
  let sign = '';
  if (/^[-+]/.test(text)) {
    sign = text[0] === '-' ? '-' : '';
    text = text.slice(1);
  } else if (/-$/.test(text)) {
    sign = '-';
    text = text.slice(0, -1);
  }
  if (text.includes(',') && text.includes('.')) {
    text = text.lastIndexOf(',') > text.lastIndexOf('.') ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  } else if (text.includes(',')) {
    text = text.replace(',', '.');
  }
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`«${value}» no es un importe`);
  if (sign && !signed) throw new Error(`«${value}» debe ser positivo`);
  return sign + text;
}

/** "2026-11-02", "02/11/2026" or "2/11/2026" (day first) as ISO. */
export function normalizeDay(value: string): string {
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (!match) throw new Error(`«${value}» no es una fecha`);
  return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
}

/** RFC 4180 rows (quoted fields, doubled quotes, newlines inside quotes) with this delimiter. */
export function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^﻿/, '');
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

function detectDelimiter(header: string): string {
  const counts = [';', ',', '\t'].map((candidate) => [candidate, header.split(candidate).length] as const);
  return counts.sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * A CSV whose header names canonical columns (see CANONICAL_COLUMNS). Without
 * a `direction` column the amount's sign decides it (negative = money out),
 * as most bank exports print it. Each line keeps its original cells as `raw`.
 */
export function parseEvidenceCsv(text: string): ParsedEvidence {
  const firstLine = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? '';
  const rows = parseCsvRows(text, detectDelimiter(firstLine));
  if (rows.length < 2) return { items: [], errors: ['El archivo no tiene movimientos'] };
  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  const missing = ['booked_on', 'amount'].filter((column) => !header.includes(column));
  if (missing.length) return { items: [], errors: [`Faltan las columnas ${missing.join(', ')}`] };
  const unknown = header.filter((column) => column && !CANONICAL_COLUMNS.includes(column));
  const items: EvidenceItem[] = [];
  const errors: string[] = unknown.length ? [`Columnas ignoradas: ${unknown.join(', ')} (se conservan en el original)`] : [];
  rows.slice(1).forEach((cells, index) => {
    const line = index + 2;
    const raw: Record<string, string> = {};
    rows[0].forEach((name, column) => (raw[name.trim() || `column_${column + 1}`] = cells[column] ?? ''));
    const cell = (column: string) => (header.includes(column) ? (cells[header.indexOf(column)] ?? '').trim() : '');
    try {
      items.push(itemFromCells(cell, raw));
    } catch (error) {
      errors.push(`Línea ${line}: ${(error as Error).message}`);
    }
  });
  return { items, errors };
}

function itemFromCells(cell: (column: string) => string, raw: Record<string, string>): EvidenceItem {
  const amount = normalizeDecimal(cell('amount'));
  const written = cell('direction').toLowerCase();
  const direction: EvidenceDirection | null = ['credit', 'crdt', 'abono', 'haber', 'in'].includes(written)
    ? 'credit'
    : ['debit', 'dbit', 'cargo', 'debe', 'out'].includes(written)
      ? 'debit'
      : written
        ? null
        : amount.startsWith('-')
          ? 'debit'
          : 'credit';
  if (!direction) throw new Error(`dirección «${cell('direction')}» desconocida (credit o debit)`);
  const item: EvidenceItem = { booked_on: normalizeDay(cell('booked_on')), amount: amount.replace(/^-/, ''), direction, raw };
  const valueDate = cell('value_date');
  if (valueDate) item['value_date'] = normalizeDay(valueDate);
  for (const field of TEXT_FIELDS) {
    const value = cell(field);
    if (value) item[field] = field.endsWith('currency') ? value.toUpperCase() : value;
  }
  for (const field of DECIMAL_FIELDS) {
    const value = cell(field);
    if (value) item[field] = normalizeDecimal(value, field === 'balance_after');
  }
  return item;
}

/** A JSON file: an array of canonical items, or `{ "items": [...] }`. Sent as written; the server validates it. */
export function parseEvidenceJson(text: string): ParsedEvidence {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { items: [], errors: ['El archivo no es JSON válido'] };
  }
  const items = Array.isArray(data) ? data : (data as { items?: unknown })?.items;
  if (!Array.isArray(items) || !items.length) return { items: [], errors: ['El JSON debe ser una lista de movimientos o { "items": [...] }'] };
  return { items: items as EvidenceItem[], errors: [] };
}

/**
 * Submissions of at most `size` lines that never split a booking day:
 * identical lines of one day must travel together, because their repeats are
 * counted per submission. Null when a single day has more lines than `size`.
 */
export function chunkByDay(items: EvidenceItem[], size = MAX_BATCH_ITEMS): EvidenceItem[][] | null {
  const days = new Map<string, EvidenceItem[]>();
  for (const item of items) {
    const day = String(item.booked_on);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  const chunks: EvidenceItem[][] = [];
  let current: EvidenceItem[] = [];
  for (const group of days.values()) {
    if (group.length > size) return null;
    if (current.length + group.length > size) {
      chunks.push(current);
      current = [];
    }
    current = current.concat(group);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export interface BankBalanceGap {
  /** Latest balance the bank reported, formatted. */
  amount: string;
  /** When it was observed: the last sync time, or the bank's balance date. */
  when: string | null;
  sourceId: string;
}

/**
 * The bank's latest reported balance when it differs from Relay's balance for
 * the linked account, or null when they agree or there is nothing comparable.
 * A liability is compared by magnitude: banks report card debt with either sign.
 */
export function bankBalanceGap(
  account: { balance_cents: number; currency: string; classification: 'asset' | 'liability' },
  source: EvidenceSource,
  today = new Date(),
): BankBalanceGap | null {
  const balance = source.latest_balance;
  if (!balance || balance.currency !== account.currency) return null;
  const units = minorUnits(balance.currency);
  const bankCents = Math.round(Number(balance.amount) * units);
  if (!Number.isFinite(bankCents)) return null;
  const relay = account.classification === 'liability' ? Math.abs(account.balance_cents) : account.balance_cents;
  const bank = account.classification === 'liability' ? Math.abs(bankCents) : bankCents;
  if (relay === bank) return null;

  const synced = source.bank_connection?.last_synced_at;
  let when: string | null = null;
  if (synced) {
    const at = new Date(synced);
    when = `${dayLabel(isoDate(at), today).toLocaleLowerCase('es')}, ${at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
  } else if (balance.date) {
    when = dayLabel(balance.date, today).toLocaleLowerCase('es');
  }
  return { amount: formatMoney(bankCents, balance.currency), when, sourceId: source.id };
}
