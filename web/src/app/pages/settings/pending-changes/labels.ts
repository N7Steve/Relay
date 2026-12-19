import { formatMoney, minorUnits } from '../../../core/format';
import type { PendingChange, PendingChangeDetail, PendingChangeGroup } from '../../../core/settings';

/** Wording of classic config/locales/views/settings/pending_changes/es.yml. */
const TYPES: Record<string, [string, string]> = {
  expenses: ['gasto', 'gastos'],
  income: ['ingreso', 'ingresos'],
  transfers: ['transferencia', 'transferencias'],
  transactions: ['movimiento', 'movimientos'],
  categories: ['categoría', 'categorías'],
  merchants: ['comercio', 'comercios'],
  tags: ['etiqueta', 'etiquetas'],
  rules: ['regla', 'reglas'],
  trades: ['operación de inversión', 'operaciones de inversión'],
  holdings: ['posición', 'posiciones'],
  valuations: ['valoración', 'valoraciones'],
  accounts: ['cuenta', 'cuentas'],
  budgets: ['cambio de presupuesto', 'cambios de presupuesto'],
  goals: ['cambio de objetivo', 'cambios de objetivos'],
  agenda: ['cambio de agenda', 'cambios de agenda'],
  files: ['importación o documento', 'importaciones o documentos'],
  integrations: ['conexión o sincronización', 'conexiones o sincronizaciones'],
  settings: ['cambio de perfil o ajustes', 'cambios de perfil o ajustes'],
  organization: ['cambio de organización', 'cambios de organización'],
  movements: ['cambio financiero', 'cambios financieros'],
  knowledge: ['entrada de conocimiento', 'entradas de conocimiento'],
  consolidations: ['consolidación', 'consolidaciones'],
  review_points: ['punto de revisión', 'puntos de revisión'],
};

const ACTIONS: Record<string, string> = {
  create: 'Añadir',
  update: 'Modificar o ejecutar',
  delete: 'Eliminar o desconectar',
  prepare: 'Preparar o previsualizar',
};

export interface StatusInfo {
  label: string;
  /** Tone class from SECTION_STYLES (tone-orange, tone-green…). */
  tone: string;
  icon: string;
}

const STATUSES: Record<PendingChange['status'], StatusInfo> = {
  pending: { label: 'Pendiente de aprobación', tone: 'tone-orange', icon: 'clock' },
  approved: { label: 'Aprobada, esperando ejecución', tone: 'tone-blue', icon: 'loader-circle' },
  applying: { label: 'Aplicando cambios aprobados', tone: 'tone-blue', icon: 'loader-circle' },
  applied: { label: 'Aplicada', tone: 'tone-green', icon: 'circle-check' },
  failed: { label: 'Detenida por un error', tone: 'tone-red', icon: 'circle-alert' },
  rejected: { label: 'Descartada', tone: 'tone-gray', icon: 'circle-x' },
};

const STATES: Record<string, [string, string]> = {
  pending: ['sin aplicar', 'sin aplicar'],
  applied: ['aplicada', 'aplicadas'],
  failed: ['fallida', 'fallidas'],
  rejected: ['descartada', 'descartadas'],
};

const FIELDS: Record<string, string> = {
  name: 'Nombre',
  date: 'Fecha',
  amount: 'Importe',
  currency: 'Moneda',
  notes: 'Notas',
  category_id: 'Categoría',
  merchant_id: 'Comercio',
  tag_ids: 'Etiquetas',
  excluded: 'Excluida',
  import_protected: 'Protección de importación',
  shared_expense: 'Gasto compartido',
  kind: 'Tipo',
  forecast_behavior: 'Comportamiento de previsión',
  account_id: 'Cuenta',
  source_account_id: 'Cuenta de origen',
  destination_account_id: 'Cuenta de destino',
  title: 'Título',
  color: 'Color',
  icon: 'Icono',
  frequency: 'Frecuencia',
  start_date: 'Fecha de inicio',
  end_date: 'Fecha de fin',
  target_account_id: 'Cuenta destino',
  payment_type: 'Tipo de pago',
  auto_confirm: 'Confirmación automática',
  amount_estimated: 'Importe estimado',
  status: 'Estado',
  confirm_date: 'Fecha de confirmación',
  reason: 'Motivo',
  body: 'Explicación',
  examples: 'Ejemplos',
  concepts: 'Conceptos reconocibles',
  topic: 'Tema',
  as_of: 'Consolidada hasta',
  balance: 'Saldo verificado',
  balance_source: 'Origen del saldo',
};

const OPERATIONS: Record<string, string> = {
  create_scheduled_payment: 'Nuevo pago programado',
  update_scheduled_payment: 'Editar pago programado',
  set_scheduled_payment_status: 'Pausar o reanudar pago programado',
  delete_scheduled_payment: 'Eliminar pago programado y su agenda',
  confirm_scheduled_date: 'Confirmar fecha programada',
  skip_scheduled_date: 'Omitir fecha programada',
  run_scheduled_payments: 'Generar ocurrencias vencidas',
  confirm_scheduled_entry: 'Confirmar ocurrencia',
  reject_scheduled_entry: 'Rechazar ocurrencia',
  retract_scheduled_entry: 'Deshacer confirmación y eliminar su movimiento',
  restore_scheduled_entry: 'Restaurar ocurrencia',
  revert_future_scheduled_entry: 'Devolver ocurrencia a programada',
  purge_pending_scheduled_entry: 'Eliminar ocurrencia pendiente',
  create_knowledge_entry: 'Nueva entrada de conocimiento',
  update_knowledge_entry: 'Mejorar o validar conocimiento',
  delete_knowledge_entry: 'Eliminar conocimiento',
  create_review_point: 'Marcar punto de revisión tras la sincronización',
  create_consolidation: 'Declarar la cuenta consolidada',
  delete_consolidation: 'Eliminar consolidación',
};

/** Agenda enums reuse the Agenda labels (classic Settings::PendingChangesHelper::ENUM_LABELS). */
const ENUMS: Record<string, Record<string, string>> = {
  frequency: { once: 'Una sola vez', daily: 'Diario', weekly: 'Semanal', biweekly: 'Quincenal', monthly: 'Mensual', quarterly: 'Trimestral', yearly: 'Anual' },
  payment_type: { expense: 'Gasto', income: 'Ingreso', transfer: 'Transferencia' },
  status: {
    scheduled: 'Programado',
    pending: 'Pendiente',
    skipped: 'Omitido',
    confirmed: 'Confirmado',
    overdue: 'Vencido',
    active: 'Activo',
    paused: 'Pausado',
    completed: 'Completado',
    validated: 'Validada',
    hypothesis: 'Hipótesis',
  },
  topic: {
    identification: 'Identificación',
    classification: 'Clasificación',
    grouping: 'Agrupación',
    refunds: 'Devoluciones y reembolsos',
    transfers: 'Transferencias',
    balances: 'Saldos',
    other: 'Otros',
  },
  balance_source: {
    manual: 'Comprobado a mano',
    statement: 'Extracto',
    bank_api: 'App o API del banco',
    screenshot: 'Captura de pantalla',
    bank_evidence: 'Evidencia bancaria',
    other: 'Otro',
  },
};

/** "3 gastos" in the classic wording. */
export function changeTypeLabel(type: string, count: number): string {
  const [one, other] = TYPES[type] ?? ['cambio', 'cambios'];
  return `${count} ${count === 1 ? one : other}`;
}

export function actionLabel(action: string): string {
  return ACTIONS[action] ?? action;
}

export function statusInfo(status: string): StatusInfo {
  return STATUSES[status as PendingChange['status']] ?? { label: status, tone: 'tone-gray', icon: 'info' };
}

/** "2 aplicadas · 1 sin aplicar". */
export function statesLabel(states: Record<string, number>): string {
  return Object.entries(states)
    .map(([state, count]) => {
      const [one, other] = STATES[state] ?? [state, state];
      return `${count} ${count === 1 ? one : other}`;
    })
    .join(' · ');
}

export function stateLabel(state: string): string {
  return STATES[state]?.[0] ?? state;
}

/** What the proposal touches, as classic pending_change_types: "3 gastos · 1 etiqueta". */
export function proposalSummary(change: PendingChange): string {
  const totals = new Map<string, number>();
  for (const group of change.groups) totals.set(group.type, (totals.get(group.type) ?? 0) + group.count);
  return [...totals].map(([type, count]) => changeTypeLabel(type, count)).join(' · ');
}

/** Accounts (or names) a group touches, as classic pending_change_context. */
export function groupContext(group: PendingChangeGroup): string {
  const accounts = group.accounts.map((account) => {
    if (account.name === null) return 'Cuenta no disponible';
    return account.proposed ? `Cuenta propuesta: ${account.name}` : account.name;
  });
  if (accounts.length) return accounts.join(' → ');
  if (!group.names.length) return '—';
  const names = group.names.slice(0, 3).join(', ');
  const remaining = group.names.length - 3;
  return remaining > 0 ? `${names} y ${remaining} más` : names;
}

/** The proposed amount of new movements, or a dash. */
export function groupAmount(group: PendingChangeGroup): string {
  if (!group.amount || !group.currency) return '—';
  const amount = Number(group.amount);
  if (!Number.isFinite(amount)) return '—';
  try {
    return formatMoney(Math.round(amount * minorUnits(group.currency)), group.currency);
  } catch {
    return '—';
  }
}

/** One value of a comparison, as classic pending_change_value. */
export function valueLabel(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (value === true) return 'Sí';
  if (value === false) return 'No';
  if (Array.isArray(value)) return value.map((item) => valueLabel(item)).join(', ');
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if ('unavailable' in record) return 'No disponible';
    if ('proposed' in record) return `Propuesto: ${record['proposed'] ?? 'Resultado de un paso anterior'}`;
    return typeof record['label'] === 'string' ? record['label'] : 'Cuenta no disponible';
  }
  return String(value);
}

export function fieldLabel(field: string): string {
  return FIELDS[field] ?? field;
}

/** A field value with Agenda enums translated (classic pending_change_field_value). */
export function fieldValue(field: string, value: unknown): string {
  if (typeof value === 'string' && ENUMS[field]) return ENUMS[field][value] ?? value;
  return valueLabel(value);
}

export function operationLabel(detail: PendingChangeDetail): string | null {
  return OPERATIONS[detail.operation] ?? null;
}

/** Date, amount and account of the item, as one line. */
export function detailContext(detail: PendingChangeDetail): string {
  return (detail.context ?? []).map((value) => valueLabel(value)).join(' · ');
}
