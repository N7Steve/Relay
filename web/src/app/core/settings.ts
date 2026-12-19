import { Injectable, inject } from '@angular/core';
import { Api } from './api';
import type { Paged } from './planning';
import type { ThemeChoice } from './theme';

// ── Types ──────────────────────────────────────────────────────

export interface Profile {
  id: string;
  first_name: string | null;
  last_name: string | null;
  locale: string | null;
  role: string;
}

export interface FullPreferences {
  show_sidebar: boolean;
  default_period: string;
  default_account_order: string;
  theme: ThemeChoice;
  preview_features_enabled: boolean;
  /** Show shared expenses; hiding them keeps every movement's mark. */
  shared_expenses_enabled: boolean;
  /** Report sections in the user's order, shared with the classic reports (empty: default order). */
  reports_section_order?: string[];
  /** Home widgets in the user's order and the hidden ones (empty: defaults). */
  home_section_order?: string[];
  home_hidden_sections?: string[];
}

export interface FamilySettings {
  id: string;
  name: string | null;
  currency: string;
  country: string | null;
  date_format: string;
  timezone: string | null;
  locale: string;
  month_start_day: number;
  personal_budgets: boolean;
  household_budget_enabled: boolean;
  moniker: 'Family' | 'Group';
  default_account_sharing: 'shared' | 'private';
  enabled_currencies: string[] | null;
}

export type MemberRole = 'guest' | 'member' | 'admin' | 'super_admin';

export interface Member {
  id: string;
  first_name: string | null;
  last_name: string | null;
  role: MemberRole;
  active: boolean;
  /** Profile picture (`/api/v1/users/:id/avatar?v=…`); null shows the initials. */
  avatar_url?: string | null;
}

export interface Invitation {
  id: string;
  email: string;
  role: 'member' | 'guest' | 'admin';
  expires_at: string | null;
}

export interface UserSession {
  id: string;
  created_at: string;
  updated_at: string;
}

export interface ApiKey {
  id: string;
  name: string;
  scopes: string[];
  source: string | null;
  expires_at: string | null;
  last_used_at: string | null;
}

export interface OauthGrant {
  id: string;
  application_id: string;
  name: string | null;
  scopes: string[];
  expires_in: number | null;
  created_at: string;
}

export interface SecurityOverview {
  mfa_enabled: boolean;
  passkey_count: number;
  sso_identity_count: number;
  sessions: number;
  active_api_keys: number;
}

export interface SettingsCategory {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
  parent: { id: string; name: string } | null;
  subcategories_count: number;
}

export interface SettingsTag {
  id: string;
  name: string;
  color: string | null;
}

export interface SettingsMerchant {
  id: string;
  name: string;
  type: string;
  logo_url: string | null;
  color?: string | null;
  website_url?: string | null;
}

export interface MerchantChanges {
  name?: string;
  color?: string;
  website_url?: string;
  delete_custom_logo?: boolean;
}

export interface CreatedApiKey {
  id: string;
  name: string;
  scopes: string[];
  key: string;
  created_at: string;
}

export interface PendingChangeGroup {
  type: string;
  action: string;
  currency: string | null;
  accounts: { name: string | null; proposed: boolean }[];
  names: string[];
  count: number;
  amount: string | null;
  states: Record<string, number>;
  details: PendingChangeDetail[];
}

/** One item a proposal changes: current and proposed value per field (read now, not a history). */
export interface PendingChangeDetail {
  name: string | null;
  operation: string;
  state: string;
  error: string | null;
  changes: { field: string; before: unknown; after: unknown }[];
  /** Only from GET /pending_changes/:id: date, amount, currency and account of the item. */
  context?: unknown[];
}

export interface PendingChange {
  id: string;
  status: 'pending' | 'approved' | 'applying' | 'applied' | 'failed' | 'rejected';
  created_at: string;
  credential_name: string | null;
  operations_count: number;
  applied_count: number;
  connection_unavailable: boolean;
  review_token: string | null;
  groups: PendingChangeGroup[];
  /** Only from GET /pending_changes/:id: why execution stopped. */
  failure_message?: string | null;
  /** Only from GET /pending_changes/:id: the assistant's balance verification, if any. */
  verification?: PendingChangeVerification | null;
}

/** verify_proposal as recorded on the proposal (Api::V1::PendingChangesController#verification_json). */
export interface PendingChangeVerification {
  verified_at: string | null;
  /** The operations have not changed since the verification. */
  current: boolean;
  /** Movements of a verified account changed since: approval would apply nothing. */
  ledger_changed: boolean;
  complete: boolean;
  balanced: boolean | null;
  accounts: {
    account_id: string;
    name: string;
    currency: string;
    date: string;
    balance_before: string | null;
    balance_after: string | null;
    net_change: string | null;
    target_balance: string | null;
    difference: string | null;
    balanced: boolean | null;
    error: string | null;
    strategy_note?: string;
  }[];
  warnings: { account_name: string | null; as_of: string; message: string }[];
  failed_operations: { name: string; status: string; error?: string; reason?: string }[];
}

export interface Backup {
  id: string;
  status: 'pending' | 'processing' | 'completed' | 'failed' | string;
  name: string | null;
  downloadable: boolean;
  created_at: string;
  updated_at: string;
}

/** Download link of a finished backup (redirects to the stored file). */
export function backupDownloadUrl(id: string): string {
  return `/api/v1/family_exports/${id}/download`;
}

// ── Option lists (mirroring the Rails models) ──────────────────

export const PERIOD_OPTIONS: { value: string; label: string }[] = [
  { value: 'last_day', label: 'Último día' },
  { value: 'current_week', label: 'Esta semana' },
  { value: 'last_7_days', label: 'Últimos 7 días' },
  { value: 'current_month', label: 'Este mes' },
  { value: 'last_month', label: 'Mes pasado' },
  { value: 'last_30_days', label: 'Últimos 30 días' },
  { value: 'last_90_days', label: 'Últimos 90 días' },
  { value: 'current_year', label: 'Este año' },
  { value: 'last_365_days', label: 'Últimos 365 días' },
  { value: 'last_5_years', label: 'Últimos 5 años' },
  { value: 'last_10_years', label: 'Últimos 10 años' },
  { value: 'all_time', label: 'Todo' },
];

export const ACCOUNT_ORDER_OPTIONS: { value: string; label: string }[] = [
  { value: 'name_asc', label: 'Nombre (A–Z)' },
  { value: 'name_desc', label: 'Nombre (Z–A)' },
  { value: 'balance_asc', label: 'Saldo (menor a mayor)' },
  { value: 'balance_desc', label: 'Saldo (mayor a menor)' },
];

export const LOCALE_OPTIONS: { value: string; label: string }[] = [
  { value: 'es', label: 'Español' },
  { value: 'ca', label: 'Català' },
  { value: 'en', label: 'English' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'it', label: 'Italiano' },
  { value: 'pt-PT', label: 'Português (Portugal)' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'nl', label: 'Nederlands' },
  { value: 'pl', label: 'Polski' },
  { value: 'ro', label: 'Română' },
  { value: 'hu', label: 'Magyar' },
  { value: 'nb', label: 'Norsk bokmål' },
  { value: 'tr', label: 'Türkçe' },
  { value: 'ru', label: 'Русский' },
  { value: 'zh-CN', label: '中文（简体）' },
  { value: 'zh-TW', label: '中文（繁體）' },
];

export const DATE_FORMAT_OPTIONS: { value: string; label: string }[] = [
  { value: '%d-%m-%Y', label: 'DD-MM-YYYY' },
  { value: '%d/%m/%Y', label: 'DD/MM/YYYY' },
  { value: '%d.%m.%Y', label: 'DD.MM.YYYY' },
  { value: '%e/%m/%Y', label: 'D/MM/YYYY' },
  { value: '%d %b %Y', label: 'DD MMM YYYY' },
  { value: '%Y-%m-%d', label: 'YYYY-MM-DD' },
  { value: '%Y/%m/%d', label: 'YYYY/MM/DD' },
  { value: '%Y.%m.%d', label: 'YYYY.MM.DD' },
  { value: '%Y%m%d', label: 'YYYYMMDD' },
  { value: '%m-%d-%Y', label: 'MM-DD-YYYY' },
  { value: '%m/%d/%Y', label: 'MM/DD/YYYY' },
];

export const CURRENCY_OPTIONS = ['EUR', 'USD', 'GBP', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'TRY', 'JPY', 'CNY', 'CAD', 'AUD', 'MXN', 'BRL', 'ARS', 'CLP', 'COP'];

export const COUNTRY_OPTIONS: { value: string; label: string }[] = [
  { value: 'ES', label: 'España' },
  { value: 'PT', label: 'Portugal' },
  { value: 'FR', label: 'Francia' },
  { value: 'DE', label: 'Alemania' },
  { value: 'IT', label: 'Italia' },
  { value: 'GB', label: 'Reino Unido' },
  { value: 'IE', label: 'Irlanda' },
  { value: 'NL', label: 'Países Bajos' },
  { value: 'BE', label: 'Bélgica' },
  { value: 'CH', label: 'Suiza' },
  { value: 'AT', label: 'Austria' },
  { value: 'US', label: 'Estados Unidos' },
  { value: 'CA', label: 'Canadá' },
  { value: 'MX', label: 'México' },
  { value: 'AR', label: 'Argentina' },
  { value: 'CO', label: 'Colombia' },
  { value: 'CL', label: 'Chile' },
  { value: 'BR', label: 'Brasil' },
];

export const ROLE_LABELS: Record<MemberRole, string> = {
  guest: 'Invitado',
  member: 'Miembro',
  admin: 'Administrador',
  super_admin: 'Superadministrador',
};

/** Time zones (IANA) offered by the browser, with the family's one kept. */
export function timezoneOptions(current?: string | null): string[] {
  let zones: string[] = [];
  try {
    zones = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    zones = [];
  }
  if (!zones.length) zones = ['Europe/Madrid', 'Atlantic/Canary', 'Europe/Lisbon', 'Europe/London', 'UTC'];
  if (current && !zones.includes(current)) zones = [current, ...zones];
  return zones;
}

/** Keeps the option list complete when the stored value is not in it. */
export function withCurrent<T extends { value: string; label: string }>(options: T[], current: string | null | undefined): { value: string; label: string }[] {
  if (!current || options.some((option) => option.value === current)) return options;
  return [{ value: current, label: current }, ...options];
}

// ── Service ────────────────────────────────────────────────────

/** Settings data: account, family, members, security, catalog and backups. */
@Injectable({ providedIn: 'root' })
export class SettingsApi {
  private readonly api = inject(Api);

  profile(): Promise<Profile> {
    return this.api.action('get_profile');
  }

  updateProfile(changes: Partial<Pick<Profile, 'first_name' | 'last_name' | 'locale'>>): Promise<Profile> {
    return this.api.write('update_profile', changes);
  }

  preferences(): Promise<FullPreferences> {
    return this.api.cachedAction('get_preferences');
  }

  updatePreferences(changes: Partial<FullPreferences>): Promise<FullPreferences> {
    return this.api.write('update_preferences', changes);
  }

  family(): Promise<FamilySettings> {
    return this.api.cachedAction('get_family_settings');
  }

  updateFamily(changes: Partial<Omit<FamilySettings, 'id'>>): Promise<FamilySettings> {
    return this.api.write('update_family_settings', changes);
  }

  members(): Promise<Member[]> {
    return this.all<Member>('list_members');
  }

  invitations(): Promise<Invitation[]> {
    return this.all<Invitation>('list_invitations');
  }

  createInvitation(email: string, role: 'member' | 'guest'): Promise<Invitation> {
    return this.api.write('create_invitation', { email, role });
  }

  revokeInvitation(id: string): Promise<unknown> {
    return this.api.write('revoke_invitation', { invitation_id: id });
  }

  /** Role changes are previewed first; the token proves the preview was seen. */
  async changeRole(userId: string, role: MemberRole): Promise<void> {
    const preview = await this.api.action<{ preview_token: string }>('preview_access_change', {
      operation: 'update_member_role',
      user_id: userId,
      role,
    });
    await this.api.write('update_member_role', { user_id: userId, role, preview_token: preview.preview_token });
  }

  security(): Promise<SecurityOverview> {
    return this.api.cachedAction('get_security_status');
  }

  sessions(): Promise<UserSession[]> {
    return this.all<UserSession>('list_sessions');
  }

  revokeSession(id: string): Promise<unknown> {
    return this.api.write('revoke_session', { session_id: id });
  }

  apiKeys(): Promise<ApiKey[]> {
    return this.all<ApiKey>('list_api_keys');
  }

  revokeApiKey(id: string): Promise<unknown> {
    return this.api.write('revoke_api_key', { api_key_id: id });
  }

  oauthGrants(): Promise<OauthGrant[]> {
    return this.all<OauthGrant>('list_oauth_grants');
  }

  revokeOauthGrant(applicationId: string): Promise<unknown> {
    return this.api.write('revoke_oauth_grant', { application_id: applicationId });
  }

  async categories(): Promise<SettingsCategory[]> {
    const all: SettingsCategory[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.cachedGet<{ categories: SettingsCategory[]; pagination: { total_pages: number } }>('/categories', {
        page,
        per_page: 100,
      });
      all.push(...result.categories);
      if (page >= result.pagination.total_pages) break;
    }
    return all;
  }

  createCategory(category: { name: string; color: string; icon?: string; parent_id?: string | null }): Promise<SettingsCategory> {
    return this.api.post('/categories', { category });
  }

  updateCategory(id: string, category: { name?: string; color?: string; icon?: string; parent_id?: string | null }): Promise<SettingsCategory> {
    return this.api.patch(`/categories/${id}`, { category });
  }

  /** Transactions move to `replacementId`, or become uncategorized. */
  deleteCategory(id: string, replacementId?: string | null): Promise<unknown> {
    const query = replacementId ? `?replacement_id=${encodeURIComponent(replacementId)}` : '';
    return this.api.delete(`/categories/${id}${query}`);
  }

  mergeCategories(targetId: string, sourceIds: string[]): Promise<{ merged_count: number }> {
    return this.api.post('/categories/merge', { target_id: targetId, source_ids: sourceIds });
  }

  restoreDefaultCategories(): Promise<{ created_count: number }> {
    return this.api.post('/categories/bootstrap');
  }

  tags(): Promise<SettingsTag[]> {
    return this.api.cachedGet('/tags');
  }

  createTag(tag: { name: string; color: string }): Promise<SettingsTag> {
    return this.api.post('/tags', { tag });
  }

  updateTag(id: string, tag: { name?: string; color?: string }): Promise<SettingsTag> {
    return this.api.patch(`/tags/${id}`, { tag });
  }

  /** With a replacement, the tag's transactions get that tag instead. */
  deleteTag(id: string, replacementId?: string | null): Promise<unknown> {
    const query = replacementId ? `?replacement_id=${encodeURIComponent(replacementId)}` : '';
    return this.api.delete(`/tags/${id}${query}`);
  }

  merchants(): Promise<SettingsMerchant[]> {
    return this.api.cachedGet('/merchants');
  }

  createMerchant(merchant: MerchantChanges, logo?: File | null): Promise<SettingsMerchant> {
    return this.api.post('/merchants', merchantBody(merchant, logo));
  }

  updateMerchant(id: string, merchant: MerchantChanges, logo?: File | null): Promise<SettingsMerchant & { converted?: boolean }> {
    return this.api.patch(`/merchants/${id}`, merchantBody(merchant, logo));
  }

  deleteMerchant(id: string): Promise<unknown> {
    return this.api.delete(`/merchants/${id}`);
  }

  mergeMerchants(targetId: string, sourceIds: string[]): Promise<{ merged_count: number }> {
    return this.api.post('/merchants/merge', { target_id: targetId, source_ids: sourceIds });
  }

  /** Relay web session only; the plain key comes back once. */
  createApiKey(name: string, scope: 'read' | 'read_write'): Promise<CreatedApiKey> {
    return this.api.post('/api_keys', { api_key: { name, scopes: scope } });
  }

  async pendingChanges(): Promise<PendingChange[]> {
    return (await this.api.get<{ data: PendingChange[] }>('/pending_changes')).data;
  }

  /** One proposal with the full change detail (classic settings/pending_changes#show). */
  pendingChange(id: string): Promise<PendingChange> {
    return this.api.get(`/pending_changes/${encodeURIComponent(id)}`);
  }

  reviewPendingChange(id: string, decision: 'approve' | 'reject', reviewToken: string): Promise<PendingChange> {
    return this.api.post(`/pending_changes/${id}/${decision}`, { review_token: reviewToken });
  }

  /** Not cached: the data section polls it while a backup is being generated. */
  backups(): Promise<Backup[]> {
    return this.all<Backup>('list_backups', false);
  }

  createBackup(): Promise<Backup> {
    return this.api.write('create_family_backup');
  }

  deleteBackup(id: string): Promise<unknown> {
    return this.api.write('delete_backup', { backup_id: id });
  }

  private async all<T>(operation: string, cached = true): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; page <= 20; page++) {
      const args = { page, per_page: 100 };
      const result = await (cached ? this.api.cachedAction<Paged<T>>(operation, args) : this.api.action<Paged<T>>(operation, args));
      items.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return items;
  }
}

/** JSON, or multipart when a logo file is sent (Rails reads both as merchant[...]). */
function merchantBody(merchant: MerchantChanges, logo?: File | null): unknown {
  if (!logo) return { merchant };
  const form = new FormData();
  for (const [key, value] of Object.entries(merchant)) {
    if (value !== undefined && value !== null) form.append(`merchant[${key}]`, String(value));
  }
  form.append('merchant[custom_logo]', logo);
  return form;
}
