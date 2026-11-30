import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Api } from '../../core/api';

// ── API shapes ─────────────────────────────────────────────────

export interface RuleCondition {
  id?: string;
  condition_type: string;
  operator: string;
  value: string | null;
  sub_conditions: RuleCondition[];
}

export interface RuleAction {
  id?: string;
  action_type: string;
  value: string | null;
}

export interface Rule {
  id: string;
  name: string | null;
  resource_type: string;
  active: boolean;
  effective_date: string | null;
  conditions: RuleCondition[];
  actions: RuleAction[];
  created_at?: string;
  updated_at?: string;
}

export type FilterType = 'text' | 'number' | 'select';

/** get_rule_options: the condition filters and action executors the family can use. */
export interface RuleOptions {
  conditions: {
    type: FilterType;
    key: string;
    label: string;
    operators: [string, string][];
    options: [string, string][] | null;
    number_step?: number;
  }[];
  actions: {
    type: 'select' | 'multi_select' | 'text' | 'function';
    key: string;
    label: string;
    options: [string, string][] | null;
  }[];
}

export interface RuleRun {
  id: string;
  rule_id: string;
  rule_name: string | null;
  execution_type: 'manual' | 'scheduled';
  status: 'pending' | 'success' | 'failed';
  transactions_queued: number;
  transactions_processed: number;
  transactions_modified: number;
  transactions_blocked?: number;
  pending_jobs_count: number;
  executed_at: string;
  error_message: string | null;
  rule: { id: string; name: string | null; active: boolean } | null;
}

interface RestPage<T> {
  data: T[];
  meta: { current_page: number; next_page: number | null; total_pages: number; total_count: number };
}

// ── Spanish labels ─────────────────────────────────────────────

/** Field names as they read in a sentence ("descripción contiene…"). */
export const FIELD_NOUNS: Record<string, string> = {
  transaction_name: 'descripción',
  transaction_amount: 'importe',
  transaction_merchant: 'comercio',
  transaction_category: 'categoría',
  transaction_tag: 'etiqueta',
  transaction_account: 'cuenta',
  transaction_details: 'detalles',
  transaction_notes: 'notas',
  transaction_type: 'tipo',
};

export const FIELD_LABELS: Record<string, string> = {
  transaction_name: 'Descripción',
  transaction_amount: 'Importe',
  transaction_merchant: 'Comercio',
  transaction_category: 'Categoría',
  transaction_tag: 'Etiqueta',
  transaction_account: 'Cuenta',
  transaction_details: 'Detalles del banco',
  transaction_notes: 'Notas',
  transaction_type: 'Tipo de movimiento',
};

export const FIELD_ICONS: Record<string, string> = {
  transaction_name: 'receipt',
  transaction_amount: 'banknote',
  transaction_merchant: 'store',
  transaction_category: 'shapes',
  transaction_tag: 'tag',
  transaction_account: 'wallet',
  transaction_details: 'info',
  transaction_notes: 'notebook-pen',
  transaction_type: 'arrow-left-right',
};

export const OPERATOR_LABELS: Record<string, string> = {
  like: 'contiene',
  not_like: 'no contiene',
  '=': 'es',
  '!=': 'no es',
  '>': 'mayor que',
  '>=': 'mayor o igual que',
  '<': 'menor que',
  '<=': 'menor o igual que',
  is_null: 'está vacío',
  is_not_null: 'no está vacío',
  and: 'y',
  or: 'o',
};

/** Operators that take no value. */
export const VALUELESS = new Set(['is_null', 'is_not_null']);

export const TYPE_LABELS: Record<string, string> = { income: 'Ingreso', expense: 'Gasto', transfer: 'Transferencia' };

export const ACTION_LABELS: Record<string, string> = {
  set_transaction_category: 'Poner la categoría',
  set_transaction_tags: 'Poner las etiquetas',
  set_transaction_merchant: 'Poner el comercio',
  set_transaction_name: 'Cambiar la descripción a',
  set_investment_activity_label: 'Marcar la actividad de inversión como',
  exclude_transaction: 'Excluir de presupuestos e informes',
  set_as_transfer_or_payment: 'Convertir en transferencia o pago con',
  send_email_notification: 'Avisarme por correo',
  auto_detect_merchants: 'Detectar el comercio',
};

export const ACTION_ICONS: Record<string, string> = {
  set_transaction_category: 'shapes',
  set_transaction_tags: 'tags',
  set_transaction_merchant: 'store',
  set_transaction_name: 'pencil-line',
  set_investment_activity_label: 'chart-line',
  exclude_transaction: 'eye-off',
  set_as_transfer_or_payment: 'arrow-left-right',
  send_email_notification: 'mail',
  auto_detect_merchants: 'sparkles',
};

export const ACTIVITY_LABELS: Record<string, string> = {
  Buy: 'Compra',
  Sell: 'Venta',
  'Sweep In': 'Entrada de liquidez',
  'Sweep Out': 'Salida de liquidez',
  Dividend: 'Dividendo',
  Reinvestment: 'Reinversión',
  Interest: 'Intereses',
  Fee: 'Comisión',
  Transfer: 'Transferencia',
  Contribution: 'Aportación',
  Withdrawal: 'Retirada',
  Exchange: 'Cambio de divisa',
  Other: 'Otro',
};

/** Translated label for a select option of a condition or action. */
export function optionLabel(key: string, value: string, fallback: string): string {
  if (key === 'transaction_type') return TYPE_LABELS[value] ?? fallback;
  if (key === 'set_investment_activity_label') return ACTIVITY_LABELS[value] ?? fallback;
  return fallback;
}

/** Human summary of a rule condition tree (lowercase, for sentences). */
export function describeCondition(condition: RuleCondition): string {
  if (condition.sub_conditions.length) {
    const joiner = ` ${OPERATOR_LABELS[condition.operator] ?? condition.operator} `;
    return condition.sub_conditions.map((sub) => describeCondition(sub)).join(joiner);
  }
  const field = FIELD_NOUNS[condition.condition_type] ?? condition.condition_type.replace(/_/g, ' ');
  const operator = OPERATOR_LABELS[condition.operator] ?? condition.operator;
  return VALUELESS.has(condition.operator) ? `${field} ${operator}` : `${field} ${operator} «${condition.value ?? ''}»`;
}

// ── Editor drafts ──────────────────────────────────────────────

let draftSeq = 0;
const nextKey = () => `d${++draftSeq}`;

export interface DraftCondition {
  key: string;
  condition_type: string;
  operator: string;
  value: string;
  /** Present for compound (and/or) groups. */
  sub: DraftCondition[] | null;
}

export interface DraftAction {
  key: string;
  action_type: string;
  value: string;
}

export interface RuleDraft {
  name: string;
  active: boolean;
  /** '' applies to all past and future transactions. */
  effective_date: string;
  conditions: DraftCondition[];
  actions: DraftAction[];
}

export function blankCondition(options: RuleOptions | null, type = 'transaction_name'): DraftCondition {
  const filter = options?.conditions.find((item) => item.key === type) ?? options?.conditions[0];
  return {
    key: nextKey(),
    condition_type: filter?.key ?? type,
    operator: filter?.operators[0]?.[1] ?? 'like',
    value: filter?.type === 'select' ? (filter.options?.[0]?.[1] ?? '') : '',
    sub: null,
  };
}

export function blankGroup(options: RuleOptions | null): DraftCondition {
  return { key: nextKey(), condition_type: 'compound', operator: 'or', value: '', sub: [blankCondition(options), blankCondition(options)] };
}

export function blankAction(options: RuleOptions | null, type = 'set_transaction_category'): DraftAction {
  const executor = options?.actions.find((item) => item.key === type) ?? options?.actions[0];
  return {
    key: nextKey(),
    action_type: executor?.key ?? type,
    value: executor?.type === 'select' ? (executor.options?.[0]?.[1] ?? '') : '',
  };
}

export function draftFromRule(rule: Rule | null, options: RuleOptions | null): RuleDraft {
  if (!rule) {
    return { name: '', active: true, effective_date: '', conditions: [blankCondition(options)], actions: [blankAction(options)] };
  }
  const condition = (item: RuleCondition): DraftCondition => ({
    key: nextKey(),
    condition_type: item.condition_type,
    operator: item.operator,
    value: item.value ?? '',
    sub: item.condition_type === 'compound' ? item.sub_conditions.map(condition) : null,
  });
  return {
    name: rule.name ?? '',
    active: rule.active,
    effective_date: rule.effective_date ?? '',
    conditions: rule.conditions.map(condition),
    actions: rule.actions.map((item) => ({ key: nextKey(), action_type: item.action_type, value: item.value ?? '' })),
  };
}

/**
 * Arguments for create_rule / update_rule (conditions and actions are replaced
 * as a whole). `previous` is the rule being edited: its date is only cleared
 * (sent as null) when it had one.
 */
export function draftPayload(draft: RuleDraft, previous: Pick<Rule, 'effective_date'> | null = null): Record<string, unknown> {
  const leaf = (item: DraftCondition) =>
    VALUELESS.has(item.operator)
      ? { condition_type: item.condition_type, operator: item.operator }
      : { condition_type: item.condition_type, operator: item.operator, value: item.value };
  const payload: Record<string, unknown> = {
    name: draft.name.trim(),
    active: draft.active,
    conditions: draft.conditions.map((item) =>
      item.sub ? { condition_type: 'compound', operator: item.operator, sub_conditions_attributes: item.sub.map(leaf) } : leaf(item),
    ),
    actions: draft.actions.map((item) =>
      item.value === '' ? { action_type: item.action_type } : { action_type: item.action_type, value: item.value },
    ),
  };
  if (draft.effective_date) payload['effective_date'] = draft.effective_date;
  else if (previous?.effective_date) payload['effective_date'] = null;
  return payload;
}

/** What is wrong with a draft before sending it, or null when it can be saved. */
export function draftProblem(draft: RuleDraft, options: RuleOptions | null): string | null {
  if (!draft.actions.length) return 'Añade al menos una acción.';
  const leaves = draft.conditions.flatMap((item) => item.sub ?? [item]);
  if (draft.conditions.some((item) => item.sub && !item.sub.length)) return 'Un grupo de condiciones está vacío.';
  for (const item of leaves) {
    if (!VALUELESS.has(item.operator) && !item.value.trim()) {
      return `Completa el valor de «${FIELD_LABELS[item.condition_type] ?? item.condition_type}».`;
    }
  }
  for (const item of draft.actions) {
    const executor = options?.actions.find((candidate) => candidate.key === item.action_type);
    if (executor && executor.type !== 'function' && !item.value.trim()) {
      return `Completa el valor de «${ACTION_LABELS[item.action_type] ?? executor.label}».`;
    }
  }
  return null;
}

// ── API client ─────────────────────────────────────────────────

function missingRoute(err: unknown): boolean {
  return err instanceof HttpErrorResponse && err.status === 404;
}

/**
 * Rules from /api/v1: CRUD and the guarded single-rule run through the
 * actions catalog; counts, background apply and bulk operations through the
 * REST endpoints that mirror classic RulesController. When the server is older
 * than those endpoints, falls back to the actions (preview + apply, or one by one).
 */
@Injectable({ providedIn: 'root' })
export class RulesApi {
  private readonly api = inject(Api);

  async list(): Promise<Rule[]> {
    const rules: Rule[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.cachedGet<RestPage<Rule>>('/rules', { page, per_page: 100 });
      rules.push(...result.data);
      if (!result.meta.next_page) break;
    }
    return rules;
  }

  options(): Promise<RuleOptions> {
    return this.api.cachedAction<RuleOptions>('get_rule_options');
  }

  create(draft: RuleDraft): Promise<Rule> {
    return this.api.write<Rule>('create_rule', draftPayload(draft));
  }

  update(rule: Rule, draft: RuleDraft): Promise<Rule> {
    return this.api.write<Rule>('update_rule', { rule_id: rule.id, ...draftPayload(draft, rule) });
  }

  setActive(id: string, active: boolean): Promise<Rule> {
    return this.api.write<Rule>('update_rule', { rule_id: id, active });
  }

  remove(id: string): Promise<unknown> {
    return this.api.write('delete_rule', { rule_id: id });
  }

  /** Transactions the rule would change now. */
  async affectedCount(id: string): Promise<number> {
    try {
      return (await this.api.get<{ count: number }>(`/rules/${id}/affected_count`)).count;
    } catch (err) {
      if (!missingRoute(err)) throw err;
      return (await this.api.action<{ count: number }>('preview_rule_run', { rule_id: id })).count;
    }
  }

  /** Unique transactions all rules would change now (null when the server cannot tell). */
  async totalAffectedCount(): Promise<number | null> {
    try {
      return (await this.api.get<{ count: number }>('/rules/affected_count')).count;
    } catch (err) {
      if (missingRoute(err)) return null;
      throw err;
    }
  }

  /** Activates the rule and applies it to every matching transaction. */
  async apply(id: string, ignoreLocks: boolean): Promise<void> {
    try {
      await this.api.post(`/rules/${id}/apply?ignore_attribute_locks=${ignoreLocks}`);
    } catch (err) {
      if (!missingRoute(err)) throw err;
      await this.api.write('update_rule', { rule_id: id, active: true });
      const preview = await this.api.action<{ preview_token: string }>('preview_rule_run', { rule_id: id });
      await this.api.write('apply_rule', { rule_id: id, preview_token: preview.preview_token, ignore_attribute_locks: ignoreLocks });
    }
  }

  async applyAll(rules: readonly Rule[]): Promise<void> {
    try {
      await this.api.post('/rules/apply_all');
    } catch (err) {
      if (!missingRoute(err)) throw err;
      for (const rule of rules) {
        const preview = await this.api.action<{ preview_token: string }>('preview_rule_run', { rule_id: rule.id });
        await this.api.write('apply_rule', { rule_id: rule.id, preview_token: preview.preview_token, ignore_attribute_locks: true });
      }
    }
  }

  async removeAll(rules: readonly Rule[]): Promise<void> {
    try {
      await this.api.delete('/rules/destroy_all');
    } catch (err) {
      if (!missingRoute(err)) throw err;
      for (const rule of rules) await this.remove(rule.id);
    }
  }

  /** Recent runs of every rule, or of one rule. */
  async runs(page: number, ruleId?: string): Promise<{ items: RuleRun[]; nextPage: number | null; total: number }> {
    const result = await this.api.get<RestPage<RuleRun>>('/rule_runs', { page, per_page: 10, rule_id: ruleId });
    return { items: result.data, nextPage: result.meta.next_page, total: result.meta.total_count };
  }
}

