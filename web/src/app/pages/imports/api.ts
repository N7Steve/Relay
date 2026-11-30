import { Injectable, inject } from '@angular/core';
import { Api } from '../../core/api';
import type { Paged } from '../../core/planning';
import type { Tone } from '../settings/ui';

// ── Types ──────────────────────────────────────────────────────

export type ImportStatus = 'pending' | 'importing' | 'reverting' | 'revert_failed' | 'complete' | 'failed';

export interface ImportRecord {
  id: string;
  type: string;
  status: ImportStatus;
  account_id: string | null;
  rows_count: number | null;
  error: string | null;
  summary: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  import_session_id: string | null;
}

export interface ImportConfig {
  date_col_label: string | null;
  amount_col_label: string | null;
  name_col_label: string | null;
  category_col_label: string | null;
  tags_col_label: string | null;
  notes_col_label: string | null;
  account_col_label: string | null;
  qty_col_label: string | null;
  ticker_col_label: string | null;
  price_col_label: string | null;
  entity_type_col_label: string | null;
  currency_col_label: string | null;
  exchange_operating_mic_col_label: string | null;
  date_format: string | null;
  number_format: string | null;
  signage_convention: string | null;
  col_sep: string | null;
  amount_type_strategy: string | null;
  amount_type_inflow_value: string | null;
  rows_to_skip: number | null;
  account_id: string | null;
  qif_date_format: string | null;
}

export interface ImportDetail extends ImportRecord {
  /** The server predates the wizard fields of get_import (configure in classic Relay). */
  legacy?: boolean;
  config: ImportConfig;
  column_keys: string[];
  required_column_keys: string[];
  mapping_steps: string[];
  csv: { headers: string[]; sample: Record<string, string | null>[]; error?: string } | null;
  progress: {
    uploaded: boolean;
    configured: boolean;
    cleaned: boolean;
    publishable: boolean;
    revertable: boolean;
    editable: boolean;
    data_committed: boolean;
  };
  invalid_rows_count: number;
  mapping_counts: { mappings_count: number; unassigned_mappings_count: number };
  requires_account: boolean;
  suggested_template_id: string | null;
  date_format_suggestions: { label: string; format: string; preview: string }[];
  qif: { categories: string[]; tags: string[]; selected_categories: string[] | null; selected_tags: string[] | null } | null;
  options: {
    date_formats: { label: string; value: string }[];
    number_formats: string[];
    separators: string[];
    signage_conventions: string[];
    amount_type_strategies: string[];
  };
}

export interface ImportRow {
  id: string;
  source_row_number: number | null;
  account: string | null;
  date: string | null;
  qty: string | null;
  ticker: string | null;
  exchange_operating_mic: string | null;
  price: string | null;
  amount: string | null;
  currency: string | null;
  name: string | null;
  category: string | null;
  tags: string | null;
  entity_type: string | null;
  notes: string | null;
  errors: string[];
  [key: string]: unknown;
}

export interface ImportMapping {
  id: string;
  key: string;
  value: string | null;
  type: string;
  mappable_type: string | null;
  mappable_id: string | null;
  create_when_empty: boolean;
  values_count: number | null;
  selectable_values: { label: string; value: string }[];
  create_new_key: string;
}

export interface ImportPreview {
  valid: boolean;
  totals?: Record<string, number>;
  preview_token: string;
}

export interface RevertPreview {
  entries: number;
  accounts: number;
  revertable: boolean;
  preview_token: string;
}

// ── Labels and visual metadata ─────────────────────────────────

export interface ImportTypeInfo {
  type: string;
  label: string;
  hint: string;
  icon: string;
  tone: Tone;
  group: 'csv' | 'apps' | 'backup';
  /** Needs an existing account to make sense (transactions, trades). */
  needsAccounts?: boolean;
  accept: string;
}

export const IMPORT_TYPES: ImportTypeInfo[] = [
  { type: 'TransactionImport', label: 'Movimientos', hint: 'Extracto bancario en CSV: fecha, concepto, importe…', icon: 'receipt', tone: 'indigo', group: 'csv', needsAccounts: true, accept: '.csv,.txt' },
  { type: 'TradeImport', label: 'Operaciones de inversión', hint: 'Compras y ventas de valores con ticker, cantidad y precio.', icon: 'chart-line', tone: 'yellow', group: 'csv', needsAccounts: true, accept: '.csv,.txt' },
  { type: 'AccountImport', label: 'Cuentas', hint: 'Crea cuentas con su tipo, saldo y moneda.', icon: 'building', tone: 'violet', group: 'csv', accept: '.csv,.txt' },
  { type: 'CategoryImport', label: 'Categorías', hint: 'Nombre, color, icono y categoría padre.', icon: 'shapes', tone: 'blue', group: 'csv', accept: '.csv,.txt' },
  { type: 'MerchantImport', label: 'Comercios', hint: 'Nombre, color y web de cada comercio.', icon: 'store', tone: 'orange', group: 'csv', accept: '.csv,.txt' },
  { type: 'RuleImport', label: 'Reglas', hint: 'Reglas exportadas desde otra instancia de Relay.', icon: 'workflow', tone: 'green', group: 'csv', accept: '.csv,.txt' },
  { type: 'MintImport', label: 'Mint', hint: 'Exportación de movimientos de Mint.', icon: 'leaf', tone: 'green', group: 'apps', accept: '.csv,.txt' },
  { type: 'ActualImport', label: 'Actual Budget', hint: 'Exportación CSV de Actual.', icon: 'wallet', tone: 'green', group: 'apps', accept: '.csv,.txt' },
  { type: 'YnabImport', label: 'YNAB', hint: 'Registro exportado de You Need A Budget.', icon: 'piggy-bank', tone: 'blue', group: 'apps', accept: '.csv,.txt' },
  { type: 'QifImport', label: 'QIF', hint: 'Quicken, Microsoft Money y otros (.qif).', icon: 'file-up', tone: 'indigo', group: 'apps', needsAccounts: true, accept: '.qif,.txt' },
  { type: 'RelayImport', label: 'Copia de Relay', hint: 'Copia completa en NDJSON o ZIP generada por Relay.', icon: 'database', tone: 'violet', group: 'backup', accept: '.ndjson,.json,.zip' },
];

/** Types whose upload offers a sample CSV (Import::CSV_TEMPLATE_TYPES). */
export const CSV_TEMPLATE_TYPES = new Set(['TransactionImport', 'TradeImport', 'AccountImport', 'CategoryImport', 'MerchantImport', 'RuleImport', 'MintImport', 'ActualImport', 'YnabImport']);

/**
 * The import type to preselect when an import is opened from an account
 * (`?account_id=`): an explicit valid `type` wins, investment accounts get
 * trades and every other account transactions.
 */
export function presetType(accountType: string | null | undefined, requested: string | null): string {
  const valid = IMPORT_TYPES.find((item) => item.type === requested && item.needsAccounts);
  if (valid) return valid.type;
  return accountType === 'investment' || accountType === 'crypto' ? 'TradeImport' : 'TransactionImport';
}

export function importTypeInfo(type: string): ImportTypeInfo {
  return (
    IMPORT_TYPES.find((item) => item.type === type) ?? {
      type,
      label: type.replace(/Import$/, ''),
      hint: '',
      icon: 'file-up',
      tone: 'gray',
      group: 'csv',
      accept: '*',
    }
  );
}

export const STATUS_INFO: Record<ImportStatus, { label: string; tone: Tone; icon: string }> = {
  pending: { label: 'En preparación', tone: 'orange', icon: 'pencil-line' },
  importing: { label: 'Importando', tone: 'blue', icon: 'loader-circle' },
  reverting: { label: 'Deshaciendo', tone: 'blue', icon: 'loader-circle' },
  revert_failed: { label: 'Error al deshacer', tone: 'red', icon: 'circle-x' },
  complete: { label: 'Completada', tone: 'green', icon: 'circle-check' },
  failed: { label: 'Fallida', tone: 'red', icon: 'circle-x' },
};

export function statusInfo(status: string): { label: string; tone: Tone; icon: string } {
  return STATUS_INFO[status as ImportStatus] ?? { label: status, tone: 'gray', icon: 'circle-dashed' };
}

/** Column key → Spanish label, and the configuration attribute it is read from. */
export const COLUMN_FIELDS: Record<string, { label: string; attr?: keyof ImportConfig }> = {
  date: { label: 'Fecha', attr: 'date_col_label' },
  amount: { label: 'Importe', attr: 'amount_col_label' },
  name: { label: 'Descripción', attr: 'name_col_label' },
  currency: { label: 'Moneda', attr: 'currency_col_label' },
  category: { label: 'Categoría', attr: 'category_col_label' },
  tags: { label: 'Etiquetas', attr: 'tags_col_label' },
  notes: { label: 'Notas', attr: 'notes_col_label' },
  account: { label: 'Cuenta', attr: 'account_col_label' },
  qty: { label: 'Cantidad', attr: 'qty_col_label' },
  ticker: { label: 'Ticker', attr: 'ticker_col_label' },
  price: { label: 'Precio', attr: 'price_col_label' },
  exchange_operating_mic: { label: 'Mercado (MIC)', attr: 'exchange_operating_mic_col_label' },
  entity_type: { label: 'Tipo de cuenta', attr: 'entity_type_col_label' },
  category_color: { label: 'Color' },
  category_parent: { label: 'Categoría padre' },
  category_icon: { label: 'Icono' },
  merchant_color: { label: 'Color' },
  merchant_website: { label: 'Web' },
  resource_type: { label: 'Recurso' },
  active: { label: 'Activa' },
  effective_date: { label: 'Desde' },
  conditions: { label: 'Condiciones' },
  actions: { label: 'Acciones' },
};

/** Row attributes shown in the review table for a set of column keys. */
export function rowFields(columnKeys: readonly string[]): string[] {
  const attrs = new Set(['account', 'date', 'qty', 'ticker', 'exchange_operating_mic', 'price', 'amount', 'currency', 'name', 'category', 'tags', 'entity_type', 'notes']);
  const fields = columnKeys.filter((key) => attrs.has(key));
  return fields.length ? fields : ['date', 'name', 'amount', 'currency'];
}

export const MAPPING_INFO: Record<string, { label: string; hint: string; icon: string; tone: Tone; empty: string }> = {
  'Import::CategoryMapping': { label: 'Categorías', hint: 'Elige la categoría de Relay para cada categoría del archivo.', icon: 'shapes', tone: 'violet', empty: 'Sin categoría' },
  'Import::TagMapping': { label: 'Etiquetas', hint: 'Asocia cada etiqueta del archivo con una tuya o créala.', icon: 'tags', tone: 'red', empty: 'Sin etiqueta' },
  'Import::AccountMapping': { label: 'Cuentas', hint: 'Indica en qué cuenta entra cada valor de la columna Cuenta.', icon: 'wallet', tone: 'blue', empty: 'Elige una cuenta' },
  'Import::AccountTypeMapping': { label: 'Tipos de cuenta', hint: 'Qué tipo de cuenta de Relay corresponde a cada valor.', icon: 'building', tone: 'orange', empty: 'Elige un tipo' },
};

export const TOTAL_LABELS: Record<string, string> = {
  transactions: 'Movimientos',
  trades: 'Operaciones',
  accounts: 'Cuentas nuevas',
  categories: 'Categorías nuevas',
  tags: 'Etiquetas nuevas',
  merchants: 'Comercios',
  rules: 'Reglas',
};

export type WizardStep = 'configure' | 'clean' | 'map' | 'confirm';

export interface StepInfo {
  id: WizardStep;
  label: string;
  hint: string;
  tone: Tone;
}

export const WIZARD_STEPS: StepInfo[] = [
  { id: 'configure', label: 'Configurar', hint: 'Columnas y formatos', tone: 'indigo' },
  { id: 'clean', label: 'Revisar', hint: 'Filas y errores', tone: 'orange' },
  { id: 'map', label: 'Asignar', hint: 'Categorías, etiquetas, cuentas', tone: 'violet' },
  { id: 'confirm', label: 'Confirmar', hint: 'Resumen e importación', tone: 'green' },
];

/** The first step still needing attention, the way classic Relay resumes an import. */
export function nextStep(detail: Pick<ImportDetail, 'progress' | 'mapping_steps' | 'csv'>): WizardStep {
  if (detail.csv && !detail.progress.configured) return 'configure';
  if (!detail.progress.cleaned && detail.progress.configured) return 'clean';
  if (detail.mapping_steps.length && !detail.progress.publishable) return 'map';
  return 'confirm';
}

/** Steps this import goes through (no mapping step when it has nothing to map, no configure without a CSV). */
export function stepsFor(detail: Pick<ImportDetail, 'mapping_steps' | 'csv'>): StepInfo[] {
  return WIZARD_STEPS.filter(
    (step) => (step.id !== 'map' || detail.mapping_steps.length > 0) && (step.id !== 'configure' || detail.csv !== null),
  );
}

/** Guesses the CSV separator from the first line (comma or semicolon). */
export function detectSeparator(text: string): ',' | ';' {
  const line = text.split(/\r?\n/, 1)[0] ?? '';
  let commas = 0;
  let semicolons = 0;
  let quoted = false;
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === ',') commas++;
    else if (!quoted && char === ';') semicolons++;
  }
  return semicolons > commas ? ';' : ',';
}

/** Guesses a header for a column key from common names, Spanish or English. */
export function guessHeader(key: string, headers: readonly string[]): string | null {
  const aliases: Record<string, string[]> = {
    date: ['date', 'fecha', 'fecha valor', 'fecha operación', 'fecha operacion', 'f. valor', 'f. operación'],
    amount: ['amount', 'importe', 'cantidad', 'importe (eur)', 'importe eur', 'valor'],
    name: ['name', 'concepto', 'descripción', 'descripcion', 'description', 'payee', 'beneficiario', 'detalle'],
    currency: ['currency', 'moneda', 'divisa'],
    category: ['category', 'categoría', 'categoria'],
    tags: ['tags', 'etiquetas'],
    notes: ['notes', 'notas', 'memo', 'observaciones'],
    account: ['account', 'cuenta', 'account name'],
    qty: ['qty', 'quantity', 'cantidad', 'títulos', 'participaciones'],
    ticker: ['ticker', 'symbol', 'símbolo', 'isin'],
    price: ['price', 'precio'],
    entity_type: ['type', 'tipo', 'account type', 'entity_type'],
  };
  const normalized = headers.map((header) => header.trim().toLowerCase());
  for (const alias of aliases[key] ?? [key]) {
    const index = normalized.indexOf(alias);
    if (index >= 0) return headers[index];
  }
  return null;
}

// ── Service ────────────────────────────────────────────────────

/** Import operations from /api/v1/actions (Mcp::ProcessCatalog). */
@Injectable({ providedIn: 'root' })
export class ImportsApi {
  private readonly api = inject(Api);

  async list(): Promise<ImportRecord[]> {
    const items: ImportRecord[] = [];
    for (let page = 1; page <= 10; page++) {
      const result = await this.api.action<Paged<ImportRecord>>('list_imports', { page, per_page: 100 });
      items.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return items;
  }

  async get(id: string): Promise<ImportDetail> {
    return withDetailDefaults(await this.api.action<Partial<ImportDetail> & ImportRecord>('get_import', { import_id: id }));
  }

  /** Sample CSV with the columns a type expects (classic "download sample CSV"). */
  csvTemplate(type: string, accountId?: string): Promise<{ filename: string; csv: string; content_type: string }> {
    return this.api.cachedAction('get_import_csv_template', { type, account_id: accountId || undefined });
  }

  start(type: string, uploadToken: string, config: Partial<ImportConfig> = {}): Promise<ImportRecord> {
    return this.api.write('start_import', { ...clean(config), type, upload_token: uploadToken });
  }

  configure(id: string, config: Partial<ImportConfig>): Promise<ImportRecord> {
    return this.api.write('configure_import', { ...clean(config), import_id: id });
  }

  applyTemplate(id: string, templateId: string): Promise<ImportRecord> {
    return this.api.write('apply_import_template', { import_id: id, template_id: templateId });
  }

  selectQif(id: string, categories: string[], tags: string[]): Promise<ImportRecord> {
    return this.api.write('select_qif_categories', { import_id: id, categories, tags });
  }

  rows(id: string, page: number, onlyInvalid: boolean): Promise<Paged<ImportRow>> {
    return this.api.action('list_import_rows', { import_id: id, page, per_page: 50, only_invalid: onlyInvalid || undefined });
  }

  updateRow(id: string, rowId: string, values: Record<string, string>): Promise<ImportRow> {
    return this.api.write('update_import_row', { import_id: id, row_id: rowId, values });
  }

  async mappings(id: string): Promise<ImportMapping[]> {
    const items: ImportMapping[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.action<Paged<ImportMapping>>('list_import_mappings', { import_id: id, page, per_page: 100 });
      items.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return items;
  }

  updateMapping(id: string, mapping: ImportMapping, choice: string): Promise<ImportMapping> {
    const create = choice === mapping.create_new_key;
    const isType = mapping.type === 'Import::AccountTypeMapping';
    return this.api.write('update_import_mapping', {
      import_id: id,
      mapping_id: mapping.id,
      mappable_id: !create && !isType && choice ? choice : undefined,
      value: isType ? choice || null : undefined,
      create_when_empty: create,
    });
  }

  preview(id: string): Promise<ImportPreview> {
    return this.api.action('preview_import', { import_id: id });
  }

  publish(id: string, previewToken: string): Promise<ImportRecord> {
    return this.api.write('publish_import', { import_id: id, preview_token: previewToken });
  }

  validateBackup(id: string): Promise<ImportPreview & { destination_empty: boolean; full_backup: boolean }> {
    return this.api.action('validate_backup', { import_id: id });
  }

  restoreBackup(id: string, previewToken: string): Promise<ImportRecord> {
    return this.api.write('restore_backup', { import_id: id, preview_token: previewToken });
  }

  previewRevert(id: string): Promise<RevertPreview> {
    return this.api.action('preview_revert_import', { import_id: id });
  }

  revert(id: string, previewToken: string): Promise<ImportRecord> {
    return this.api.write('revert_import', { import_id: id, preview_token: previewToken });
  }

  cancel(id: string): Promise<unknown> {
    return this.api.write('cancel_import', { import_id: id });
  }

  remove(id: string): Promise<unknown> {
    return this.api.write('delete_import', { import_id: id });
  }
}

/**
 * Fills the wizard fields an older Relay server does not send with get_import,
 * so the page shows the import (and its status) instead of failing.
 */
export function withDetailDefaults(record: Partial<ImportDetail> & ImportRecord): ImportDetail {
  const editable = (record.status === 'pending' || record.status === 'failed') && !record.import_session_id;
  return {
    config: {} as ImportConfig,
    column_keys: [],
    required_column_keys: [],
    mapping_steps: [],
    csv: null,
    invalid_rows_count: 0,
    mapping_counts: { mappings_count: 0, unassigned_mappings_count: 0 },
    requires_account: false,
    suggested_template_id: null,
    date_format_suggestions: [],
    qif: null,
    options: { date_formats: [], number_formats: [], separators: [',', ';'], signage_conventions: [], amount_type_strategies: [] },
    ...record,
    legacy: record.progress === undefined,
    progress: record.progress ?? {
      uploaded: true,
      configured: (record.rows_count ?? 0) > 0,
      cleaned: (record.rows_count ?? 0) > 0,
      publishable: (record.rows_count ?? 0) > 0,
      revertable: record.status === 'complete' || record.status === 'revert_failed',
      editable,
      data_committed: record.status === 'complete',
    },
  };
}

/** Drops empty values so the server keeps its defaults. */
function clean(config: Partial<ImportConfig>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([, value]) => value !== null && value !== undefined && value !== ''));
}
