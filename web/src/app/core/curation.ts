import { Injectable, inject } from '@angular/core';
import { Api } from './api';

/**
 * Supervised curation (Api::CurationOperations): the signed-in user's own
 * semantic knowledge, which agents acting as them use to interpret movements, review points with the corrections made since,
 * and consolidation points declared by the user. None of it depends on a bank
 * connection or on bank evidence.
 */

export type KnowledgeStatus = 'validated' | 'hypothesis';
export type KnowledgeTopic = 'identification' | 'classification' | 'grouping' | 'refunds' | 'transfers' | 'balances' | 'other';

export const KNOWLEDGE_TOPICS: { value: KnowledgeTopic; label: string }[] = [
  { value: 'identification', label: 'Identificación' },
  { value: 'classification', label: 'Clasificación' },
  { value: 'grouping', label: 'Agrupación' },
  { value: 'refunds', label: 'Devoluciones y reembolsos' },
  { value: 'transfers', label: 'Transferencias' },
  { value: 'balances', label: 'Saldos' },
  { value: 'other', label: 'Otros' },
];

export const KNOWLEDGE_STATUS_LABELS: Record<KnowledgeStatus, string> = { validated: 'Validada', hypothesis: 'Hipótesis' };

export const CHANNEL_LABELS: Record<string, string> = { web: 'Relay', api: 'API', mcp: 'Asistente', system: 'Relay' };

export function topicLabel(topic: string): string {
  return KNOWLEDGE_TOPICS.find((option) => option.value === topic)?.label ?? 'Otros';
}

export interface KnowledgeSummary {
  id: string;
  title: string;
  status: KnowledgeStatus;
  topic: KnowledgeTopic;
  account_id: string | null;
  concepts: string[];
}

export interface KnowledgeEntry extends KnowledgeSummary {
  body: string;
  examples: string | null;
  account_name: string | null;
  scope: 'global' | 'account';
  version: number;
  validated_at: string | null;
  last_channel: string;
  created_at: string;
  updated_at: string;
  capabilities: { manage: boolean };
  overlapping?: KnowledgeSummary[];
}

export interface KnowledgeDraft {
  title: string;
  body: string;
  examples: string;
  /** One concept per line, as typed. */
  concepts: string;
  topic: KnowledgeTopic;
  status: KnowledgeStatus;
  account_id: string | null;
}

export interface KnowledgeFilters {
  query?: string;
  status?: KnowledgeStatus | '';
  topic?: KnowledgeTopic | '';
  account_id?: string | null;
}

export function emptyDraft(accountId: string | null = null): KnowledgeDraft {
  return { title: '', body: '', examples: '', concepts: '', topic: 'other', status: 'validated', account_id: accountId };
}

export function draftFrom(entry: KnowledgeEntry): KnowledgeDraft {
  return {
    title: entry.title,
    body: entry.body,
    examples: entry.examples ?? '',
    concepts: entry.concepts.join('\n'),
    topic: entry.topic,
    status: entry.status,
    account_id: entry.account_id,
  };
}

/** Concepts typed one per line: trimmed, without blanks or repeats (ignoring case). */
export function parseConcepts(text: string): string[] {
  const seen = new Set<string>();
  const concepts: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const concept = line.trim().replace(/\s+/g, ' ');
    if (concept.length < 2 || seen.has(concept.toLowerCase())) continue;
    seen.add(concept.toLowerCase());
    concepts.push(concept);
  }
  return concepts;
}

/** Arguments for create/update_knowledge_entry from the form. */
export function draftArguments(draft: KnowledgeDraft): Record<string, unknown> {
  return {
    title: draft.title.trim(),
    body: draft.body.trim(),
    examples: draft.examples.trim(),
    concepts: parseConcepts(draft.concepts),
    topic: draft.topic,
    status: draft.status,
  };
}

export interface CurationFieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface CurationRow {
  entry_id: string;
  transaction_id: string | null;
  entryable_type: string;
  date: string;
  amount: string;
  currency: string;
  name: string | null;
}

export interface CurationChanges {
  modified_count: number;
  deleted_count: number;
  added_count: number;
  modified: (CurationRow & { changes: CurationFieldChange[] })[];
  deleted: CurationRow[];
  added: CurationRow[];
  truncated: boolean;
}

/**
 * current/affected: the account's reference, the latest declared. superseded: kept for audit.
 * partial: a reference declared under the former model, which only covers its own period.
 */
export type ConsolidationStatus = 'current' | 'affected' | 'superseded' | 'partial';

export interface Consolidation {
  id: string;
  account_id: string;
  as_of: string;
  balance: string;
  currency: string;
  balance_source: string;
  notes: string | null;
  coverage: 'full' | 'partial';
  window_start: string | null;
  entries_count: number;
  created_by_name: string | null;
  channel: string;
  created_at: string;
  status: ConsolidationStatus;
  current_balance: string | null;
  balance_difference: string | null;
  /** Whether Relay's balance on that date still equals the certified one (null: not calculated yet). */
  balanced: boolean | null;
  /** Null for superseded ones: only the reference is compared with the ledger. */
  changes: CurationChanges | null;
  capabilities: { delete: boolean };
}

export interface ConsolidationList {
  account_id: string;
  consolidated_through: string | null;
  latest_status: ConsolidationStatus | null;
  balanced: boolean | null;
  recalculating: boolean;
  /** Latest declared first: the first one is the reference. */
  data: Consolidation[];
}

export const BALANCE_SOURCES: { value: string; label: string }[] = [
  { value: 'manual', label: 'Comprobado a mano' },
  { value: 'statement', label: 'Extracto' },
  { value: 'bank_api', label: 'App o API del banco' },
  { value: 'screenshot', label: 'Captura de pantalla' },
  { value: 'bank_evidence', label: 'Evidencia bancaria' },
  { value: 'other', label: 'Otro' },
];

export function balanceSourceLabel(value: string): string {
  return BALANCE_SOURCES.find((option) => option.value === value)?.label ?? 'Otro';
}

export interface ReviewPoint {
  id: string;
  account_id: string;
  window_start: string;
  window_end: string;
  entries_count: number;
  notes: string | null;
  created_by_name: string | null;
  channel: string;
  created_at: string;
  /** open: compared with the live ledger; pending_review/reviewed: superseded, with its corrections kept as they stood. */
  corrections_status?: 'open' | 'pending_review' | 'reviewed';
  superseded_at?: string | null;
  reviewed_at?: string | null;
  changes?: { modified_count: number; deleted_count: number; added_count: number };
}

export interface ReviewPointChanges extends ReviewPoint {
  changes: CurationChanges;
}

/** The headline of an account's consolidation state: never consolidated, consolidated through a date (balanced or not), affected or partial. */
export function consolidationHeadline(list: Pick<ConsolidationList, 'consolidated_through' | 'latest_status' | 'balanced' | 'recalculating' | 'data'> | null): {
  tone: 'ok' | 'warning' | 'none';
  label: string;
} {
  if (!list || !list.data.length) return { tone: 'none', label: 'Sin consolidar' };
  if (list.consolidated_through) {
    const label = `Consolidada hasta el ${longDate(list.consolidated_through)}`;
    return list.balanced === false && !list.recalculating ? { tone: 'warning', label: `${label}, pero el saldo no cuadra` } : { tone: 'ok', label };
  }
  const date = longDate(list.data[0].as_of);
  if (list.latest_status === 'partial') return { tone: 'warning', label: `Consolidación parcial del ${date}: consolida de nuevo` };
  return { tone: 'warning', label: `Consolidación del ${date} afectada por cambios posteriores` };
}

const longFormat = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });

export function longDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number);
  return longFormat.format(new Date(year, month - 1, day));
}

export const CHANGE_FIELD_LABELS: Record<string, string> = {
  date: 'Fecha',
  amount: 'Importe',
  currency: 'Moneda',
  name: 'Nombre',
  notes: 'Notas',
  excluded: 'Excluido',
  category_id: 'Categoría',
  merchant_id: 'Comercio',
  tag_ids: 'Etiquetas',
  kind: 'Tipo',
  transfer_id: 'Transferencia',
  parent_entry_id: 'División',
  shared_expense: 'Gasto compartido',
  household_user_ids: 'Reparto del hogar',
  household_adjustment: 'Ajuste del hogar',
  household_contributor_id: 'Aportación de',
  household_contribution_purpose: 'Destino de la aportación',
  forecast_behavior: 'Comportamiento en previsiones',
  investment_activity_label: 'Actividad de inversión',
  qty: 'Cantidad',
  price: 'Precio',
  security_id: 'Valor',
};

const CHANGE_VALUE_LABELS: Record<string, Record<string, string>> = {
  household_contribution_purpose: { common: 'Fondo común', specific: 'Gasto concreto' },
  forecast_behavior: { normal: 'Normal', exceptional_once: 'Excepcional', irregular_recurring: 'Irregular recurrente' },
};

/** A before/after value of get_curation_changes as text. */
export function changeValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.map((item) => changeValue(field, item)).join(', ') || '—';
  if (typeof value === 'object') {
    const named = value as { name?: string | null; id?: string | null };
    return named.name ?? (named.id ? 'Elemento eliminado' : '—');
  }
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (field === 'transfer_id' || field === 'parent_entry_id') return 'Vinculado';
  return CHANGE_VALUE_LABELS[field]?.[String(value)] ?? String(value);
}

@Injectable({ providedIn: 'root' })
export class Curation {
  private readonly api = inject(Api);

  /** Every readable entry matching the filters (all pages). */
  async searchKnowledge(filters: KnowledgeFilters = {}): Promise<KnowledgeEntry[]> {
    const args: Record<string, unknown> = { per_page: 100 };
    if (filters.query?.trim()) args['query'] = filters.query.trim();
    if (filters.status) args['status'] = filters.status;
    if (filters.topic) args['topic'] = filters.topic;
    if (filters.account_id) args['account_id'] = filters.account_id;
    const entries: KnowledgeEntry[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.action<{ data: KnowledgeEntry[]; pagination: { next_page: number | null } }>('search_knowledge', { ...args, page });
      entries.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return entries;
  }

  knowledgeEntry(id: string): Promise<KnowledgeEntry> {
    return this.api.action('get_knowledge_entry', { entry_id: id });
  }

  createKnowledge(draft: KnowledgeDraft): Promise<KnowledgeEntry> {
    const args = draftArguments(draft);
    if (draft.account_id) args['account_id'] = draft.account_id;
    return this.api.write('create_knowledge_entry', args);
  }

  updateKnowledge(entry: KnowledgeEntry, draft: KnowledgeDraft): Promise<KnowledgeEntry> {
    return this.api.write('update_knowledge_entry', {
      ...draftArguments(draft),
      entry_id: entry.id,
      account_id: draft.account_id,
      expected_version: entry.version,
    });
  }

  setKnowledgeStatus(entry: KnowledgeEntry, status: KnowledgeStatus): Promise<KnowledgeEntry> {
    return this.api.write('update_knowledge_entry', { entry_id: entry.id, status, expected_version: entry.version });
  }

  deleteKnowledge(id: string): Promise<unknown> {
    return this.api.write('delete_knowledge_entry', { entry_id: id });
  }

  consolidations(accountId: string): Promise<ConsolidationList> {
    return this.api.action('list_consolidations', { account_id: accountId, per_page: 100, changes_limit: 20 });
  }

  createConsolidation(args: { account_id: string; as_of: string; balance: string; balance_source: string; notes?: string }): Promise<Consolidation> {
    const payload: Record<string, unknown> = { ...args };
    if (!args.notes?.trim()) delete payload['notes'];
    return this.api.write('create_consolidation', payload);
  }

  deleteConsolidation(id: string): Promise<unknown> {
    return this.api.write('delete_consolidation', { consolidation_id: id });
  }

  async reviewPoints(accountId: string): Promise<ReviewPoint[]> {
    const result = await this.api.action<{ data: ReviewPoint[] }>('list_review_points', { account_id: accountId, per_page: 20 });
    return result.data;
  }

  createReviewPoint(accountId: string, notes?: string): Promise<ReviewPoint> {
    return this.api.write('create_review_point', notes?.trim() ? { account_id: accountId, notes: notes.trim() } : { account_id: accountId });
  }

  curationChanges(accountId: string, reviewPointId?: string): Promise<ReviewPointChanges> {
    return this.api.action('get_curation_changes', reviewPointId ? { account_id: accountId, review_point_id: reviewPointId, limit: 100 } : { account_id: accountId, limit: 100 });
  }
}
