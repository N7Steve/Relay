import { minorUnits, normalizeAmount } from '../../core/format';
import type { AccountAddress, AccountableType, AccountWithDetails } from './api';

export interface Option {
  value: string;
  label: string;
}

/** Account types in the "Nueva cuenta" picker, as in classic's new-account menu. */
export const ACCOUNT_TYPES: (Option & { value: AccountableType; icon: string; hint: string; liability?: boolean })[] = [
  { value: 'Depository', label: 'Cuenta bancaria', icon: 'landmark', hint: 'Corriente, ahorro, nómina o efectivo.' },
  { value: 'Investment', label: 'Inversión', icon: 'chart-line', hint: 'Bróker, cartera gestionada o plan de pensiones.' },
  { value: 'Crypto', label: 'Cripto', icon: 'bitcoin', hint: 'Monederos y exchanges de criptomonedas.' },
  { value: 'Property', label: 'Inmueble', icon: 'house', hint: 'Vivienda, local o terreno y su valor estimado.' },
  { value: 'Vehicle', label: 'Vehículo', icon: 'car-front', hint: 'Coche o moto y su valor estimado.' },
  { value: 'OtherAsset', label: 'Otro activo', icon: 'plus', hint: 'Cualquier otra cosa de valor.' },
  { value: 'CreditCard', label: 'Tarjeta de crédito', icon: 'credit-card', hint: 'Saldo dispuesto, límite y pago mínimo.', liability: true },
  { value: 'Loan', label: 'Préstamo', icon: 'hand-coins', hint: 'Hipoteca o préstamo personal.', liability: true },
  { value: 'OtherLiability', label: 'Otra deuda', icon: 'minus', hint: 'Cualquier otra deuda.', liability: true },
];

/** Subtypes offered per type (classic SUBTYPES, Spanish labels from its locales). */
export const SUBTYPES: Partial<Record<AccountableType, Option[]>> = {
  Depository: [
    { value: 'checking', label: 'Cuenta corriente' },
    { value: 'savings', label: 'Cuenta de ahorro' },
    { value: 'payroll', label: 'Cuenta nómina' },
    { value: 'mortgage', label: 'Cuenta hipoteca' },
    { value: 'investment', label: 'Cuenta de inversión' },
    { value: 'asset', label: 'Cuenta de activos' },
    { value: 'cash', label: 'Efectivo' },
    { value: 'cd', label: 'Certificado de depósito' },
    { value: 'money_market', label: 'Mercado monetario' },
    { value: 'hsa', label: 'Cuenta de ahorro sanitario' },
  ],
  // New investment accounts offer these four; a historical subtype stays selectable when editing.
  Investment: [
    { value: 'brokerage', label: 'Cuenta de corretaje (bróker)' },
    { value: 'roboadvisor', label: 'Cartera gestionada (roboadvisor)' },
    { value: 'pension', label: 'Plan de pensiones' },
    { value: 'other', label: 'Otra inversión' },
  ],
  Crypto: [
    { value: 'wallet', label: 'Cartera de criptomonedas' },
    { value: 'exchange', label: 'Exchange de criptomonedas' },
  ],
  Property: [
    { value: 'apartment', label: 'Piso' },
    { value: 'single_family_home', label: 'Vivienda unifamiliar' },
    { value: 'multi_family_home', label: 'Vivienda multifamiliar' },
    { value: 'condominium', label: 'Apartamento en comunidad' },
    { value: 'townhouse', label: 'Adosado' },
    { value: 'second_home', label: 'Segunda residencia' },
    { value: 'investment_property', label: 'Inmueble de inversión' },
    { value: 'commercial', label: 'Inmueble comercial' },
    { value: 'plot', label: 'Parcela / Terreno' },
    { value: 'agri_land', label: 'Terreno agrícola' },
  ],
};

export const INVESTMENT_TAX_TREATMENTS: Option[] = [
  { value: 'taxable', label: 'Sujeto a impuestos' },
  { value: 'tax_deferred', label: 'Impuestos diferidos' },
  { value: 'tax_exempt', label: 'Exento' },
  { value: 'tax_advantaged', label: 'Otras ventajas fiscales' },
];

export const CRYPTO_TAX_TREATMENTS: Option[] = INVESTMENT_TAX_TREATMENTS.slice(0, 3);

export const TRACKING_MODES: Option[] = [
  { value: 'positions', label: 'Posiciones y operaciones' },
  { value: 'managed', label: 'Valor de cartera gestionada' },
];

export const FINANCIAL_TREATMENTS: (Option & { hint: string })[] = [
  { value: 'included', label: 'Incluida en mis finanzas', hint: 'Cuenta en patrimonio, informes y presupuestos.' },
  { value: 'tracking', label: 'Solo seguimiento', hint: 'Suma al patrimonio pero no a ingresos y gastos.' },
  { value: 'outside_finances', label: 'Fuera de mis finanzas', hint: 'Sus traspasos cuentan como entradas o salidas.' },
];

export const AREA_UNITS: Option[] = [
  { value: 'sqm', label: 'Metros cuadrados' },
  { value: 'sqft', label: 'Pies cuadrados' },
];

export const MILEAGE_UNITS: Option[] = [
  { value: 'km', label: 'Kilómetros' },
  { value: 'mi', label: 'Millas' },
];

export function isLiability(type: string): boolean {
  return type === 'CreditCard' || type === 'Loan' || type === 'OtherLiability';
}

/** account_type of the web Account ("credit_card") to the Rails class ("CreditCard"). */
export function accountableType(accountType: string | null | undefined): AccountableType {
  const found = ACCOUNT_TYPES.find((option) => option.value.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase() === accountType);
  return found?.value ?? 'OtherAsset';
}

/** The subtypes for a type, keeping a historical value that is no longer offered. */
export function subtypeOptions(type: AccountableType, current: string | null | undefined, currentLabel?: string): Option[] {
  const options = SUBTYPES[type] ?? [];
  if (!current || options.some((option) => option.value === current)) return options;
  return [...options, { value: current, label: currentLabel || current }];
}

/** Everything the account form edits, as strings (empty = not set). */
export interface AccountDraft {
  type: AccountableType;
  name: string;
  balance: string;
  currency: string;
  openingDate: string;
  subtype: string;
  financialTreatment: string;
  institutionName: string;
  institutionDomain: string;
  notes: string;
  archived: boolean;
  transferMatcher: boolean;
  taxTreatment: string;
  trackingMode: string;
  availableCredit: string;
  minimumPayment: string;
  apr: string;
  annualFee: string;
  expirationDate: string;
  availableCreditBalance: boolean | null;
  make: string;
  model: string;
  year: string;
  mileageValue: string;
  mileageUnit: string;
  yearBuilt: string;
  areaValue: string;
  areaUnit: string;
  address: AccountAddress;
}

export function emptyDraft(type: AccountableType, currency: string, today: string): AccountDraft {
  return {
    type,
    name: '',
    balance: '',
    currency,
    openingDate: today,
    subtype: type === 'Depository' ? 'checking' : '',
    financialTreatment: 'included',
    institutionName: '',
    institutionDomain: '',
    notes: '',
    archived: false,
    transferMatcher: true,
    taxTreatment: 'taxable',
    trackingMode: '',
    availableCredit: '',
    minimumPayment: '',
    apr: '',
    annualFee: '',
    expirationDate: '',
    availableCreditBalance: null,
    make: '',
    model: '',
    year: '',
    mileageValue: '',
    mileageUnit: 'km',
    yearBuilt: '',
    areaValue: '',
    areaUnit: 'sqm',
    address: { line1: '', locality: '', region: '', country: '', postal_code: '' },
  };
}

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

/** The form's starting point for an existing account. */
export function draftFrom(account: AccountWithDetails): AccountDraft {
  const details = account.details;
  const attrs = details.accountable;
  const type = accountableType(account.account_type);
  const draft = emptyDraft(type, account.currency, '');
  return {
    ...draft,
    name: account.name,
    balance: centsToInput(account.balance_cents, account.currency),
    subtype: text(attrs['subtype'] ?? account.subtype),
    financialTreatment: details.financial_treatment,
    institutionName: text(account.institution_name),
    institutionDomain: text(account.institution_domain),
    notes: text(details.notes),
    archived: details.archived,
    transferMatcher: details.enable_transfer_matcher,
    taxTreatment: text(attrs['tax_treatment']) || 'taxable',
    trackingMode: text(attrs['tracking_mode']),
    availableCredit: text(attrs['available_credit']),
    minimumPayment: text(attrs['minimum_payment']),
    apr: text(attrs['apr']),
    annualFee: text(attrs['annual_fee']),
    expirationDate: text(attrs['expiration_date']),
    availableCreditBalance: details.treat_balance_as_available_credit ?? null,
    make: text(attrs['make']),
    model: text(attrs['model']),
    year: text(attrs['year']),
    mileageValue: text(attrs['mileage_value']),
    mileageUnit: text(attrs['mileage_unit']) || 'km',
    yearBuilt: text(attrs['year_built']),
    areaValue: text(attrs['area_value']),
    areaUnit: text(attrs['area_unit']) || 'sqm',
    address: {
      ...draft.address,
      ...Object.fromEntries(Object.entries(details.address ?? {}).map(([key, value]) => [key, key === 'id' ? value : text(value)])),
    },
  };
}

/** Minor units as an editable decimal ("-12.5" style), keeping the sign. */
export function centsToInput(cents: number | null | undefined, currency: string): string {
  if (cents === null || cents === undefined) return '';
  const units = minorUnits(currency);
  return String(Number((cents / units).toFixed(Math.round(Math.log10(units)))));
}

/**
 * normalizeAmount, reading "205.000" or "1.250.000" as Spanish thousands
 * (only dots, every group after the first of three digits).
 */
export function parseAmount(value: string): string {
  const text = value.trim().replace(/^[-+]/, '').replace(/\s|€/g, '');
  if (/^\d{1,3}(\.\d{3})+$/.test(text)) return text.replace(/\./g, '');
  return normalizeAmount(value);
}

/** parseAmount that keeps a leading minus (an overdrawn account, a debt in favour). */
export function signedAmount(value: string): string {
  const negative = value.trim().startsWith('-');
  const normalized = parseAmount(value);
  return negative && Number(normalized) !== 0 ? `-${normalized}` : normalized;
}

/** A decimal from user input, or null when the field is empty. Throws on garbage. */
function amount(value: string): string | null {
  return value.trim() ? parseAmount(value) : null;
}

function integer(value: string, label: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new Error(`${label}: introduce un número entero`);
  return parsed;
}

/**
 * create_account / update_account arguments for the draft. `editing` skips
 * what only applies on creation (opening date, type) and, with
 * `balanceEditable` false, the balance a bank or a loan contract owns.
 */
export function accountPayload(draft: AccountDraft, options: { editing: boolean; balanceEditable: boolean }): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: draft.name.trim(),
    currency: draft.currency,
    financial_treatment: draft.financialTreatment,
    institution_name: draft.institutionName.trim(),
    institution_domain: draft.institutionDomain.trim(),
    notes: draft.notes.trim(),
  };
  if (options.balanceEditable) payload['balance'] = signedAmount(draft.balance || '0');
  if (options.editing) {
    payload['archived'] = draft.archived;
    payload['enable_transfer_matcher'] = draft.transferMatcher;
  } else {
    payload['accountable_type'] = draft.type;
    if (draft.openingDate) payload['opening_balance_date'] = draft.openingDate;
  }
  const attrs: Record<string, unknown> = {};
  switch (draft.type) {
    case 'Depository':
    case 'Property':
      if (draft.subtype) payload['subtype'] = draft.subtype;
      break;
    case 'Investment':
      if (draft.subtype) payload['subtype'] = draft.subtype;
      attrs['tax_treatment'] = draft.taxTreatment;
      if (draft.trackingMode) attrs['tracking_mode'] = draft.trackingMode;
      break;
    case 'Crypto':
      if (draft.subtype) attrs['subtype'] = draft.subtype;
      attrs['tax_treatment'] = draft.taxTreatment;
      break;
    case 'CreditCard':
      attrs['available_credit'] = amount(draft.availableCredit);
      attrs['minimum_payment'] = amount(draft.minimumPayment);
      attrs['apr'] = amount(draft.apr);
      attrs['annual_fee'] = amount(draft.annualFee);
      if (draft.expirationDate) attrs['expiration_date'] = draft.expirationDate;
      break;
    case 'Vehicle':
      attrs['make'] = draft.make.trim();
      attrs['model'] = draft.model.trim();
      attrs['year'] = integer(draft.year, 'Año');
      attrs['mileage_value'] = amount(draft.mileageValue);
      attrs['mileage_unit'] = draft.mileageUnit;
      break;
    default:
      break;
  }
  if (draft.type === 'Property') {
    attrs['year_built'] = integer(draft.yearBuilt, 'Año de construcción');
    attrs['area_value'] = amount(draft.areaValue);
    attrs['area_unit'] = draft.areaUnit;
    const address = draft.address;
    const fields = { line1: address.line1, locality: address.locality, region: address.region, postal_code: address.postal_code, country: address.country };
    if (address.id || Object.values(fields).some((value) => text(value).trim())) {
      attrs['address_attributes'] = {
        ...(address.id ? { id: address.id } : {}),
        ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, text(value).trim()])),
      };
    }
  }
  // MONEY/integer fields cannot be null in the schema: leave unset ones out.
  for (const [key, value] of Object.entries(attrs)) if (value === null) delete attrs[key];
  if (Object.keys(attrs).length) payload['accountable_attributes'] = attrs;
  if (options.editing && draft.type === 'CreditCard' && draft.availableCreditBalance !== null) {
    payload['treat_balance_as_available_credit'] = draft.availableCreditBalance;
  }
  return payload;
}
