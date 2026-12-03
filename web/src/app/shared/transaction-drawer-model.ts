import type { SessionUser } from '../core/session';
import type { Transaction } from '../core/transactions';

export type DrawerResult =
  | { kind: 'saved'; transaction: Transaction }
  | { kind: 'created'; transaction: Transaction | null }
  | { kind: 'deleted'; id: string }
  /** Other movements changed too (split, transfer match, trade): reload the list. */
  | { kind: 'reshaped' };

/** How each transfer kind reads in the detail (Transaction#kind). */
export const TRANSFER_KIND_LABELS: Record<string, string> = {
  funds_movement: 'Movimiento entre cuentas',
  cc_payment: 'Pago de tarjeta',
  loan_payment: 'Pago de préstamo',
  investment_contribution: 'Aportación a inversión',
  transfer_to_excluded: 'Salida a cuenta excluida',
  transfer_from_excluded: 'Entrada desde cuenta excluida',
};

export const FORECAST_OPTIONS = [
  { value: 'normal', label: 'Normal', short: '' },
  { value: 'exceptional_once', label: 'Puntual, no prever', short: 'Puntual' },
  { value: 'irregular_recurring', label: 'Irregular, provisionar en el año', short: 'Irregular' },
];

export interface TransactionDetail {
  id: string;
  excluded: boolean;
  import_protected: boolean;
  transaction: {
    shared_expense: boolean;
    forecast_behavior: string | null;
    household_adjustment: boolean;
    household_user_ids: string[] | null;
  };
  /** Set when the movement reaches a household account (get_transaction). */
  household?: HouseholdContributionState | null;
}

/** «Aportación al hogar» of a movement: the household inflow it is or pays into. */
export interface HouseholdContributionState {
  account_id: string;
  inflow_transaction_id: string;
  contribution: boolean;
  contributor_id: string | null;
  purpose: 'common' | 'specific' | null;
  suggested_contributor_id: string | null;
  declined: boolean;
}

/** Editable options of a transaction beyond the list fields; `id` is the entry id classic Relay uses in URLs. */
export interface TransactionOptions {
  id: string;
  excluded: boolean;
  import_protected: boolean;
  shared_expense: boolean;
  forecast_behavior: string;
  household_adjustment: boolean;
  household_user_ids: string[] | null;
}

export interface HouseholdInfo {
  account_id: string;
  members: { user_id: string; name: string }[];
}

/**
 * «Aportación · Daniel», as HouseholdContribution.name_for: the contributor's first name, then last
 * name, then the email's local part. Another member only has a display name; its first word stands in.
 */
export function contributionName(
  member: { user_id: string; name: string },
  me: Pick<SessionUser, 'id' | 'first_name' | 'last_name' | 'email'> | null | undefined,
): string {
  const label =
    me?.id === member.user_id
      ? me.first_name?.trim() || me.last_name?.trim() || me.email.split('@')[0]
      : member.name.trim().split(/\s+/)[0];
  return `Aportación · ${label}`;
}
