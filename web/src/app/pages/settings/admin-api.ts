import { saveFile } from '../../core/transaction-csv';
import { Injectable, inject } from '@angular/core';
import { API_BASE, Api, newIdempotencyKey } from '../../core/api';
import { evidenceDisplayName } from '../../core/bank-evidence';
import type { Paged } from '../../core/planning';

// ── Types ──────────────────────────────────────────────────────

export type SharePermission = 'full_control' | 'read_write' | 'read_only';
export type BudgetPermission = 'read_write' | 'read_only';

export interface AccountShare {
  id: string;
  user_id: string;
  permission: SharePermission;
  include_in_finances: boolean;
}

export interface BudgetShare {
  id: string;
  owner_id: string;
  viewer_id: string;
  permission: BudgetPermission;
}

export interface ManagedAccount {
  id: string;
  name: string;
  currency: string;
  accountable_type: string;
  status: string;
  archived: boolean;
  financial_treatment: 'included' | 'tracking' | 'outside_finances';
  institution_name: string | null;
  institution_domain?: string | null;
  /** Institution or custom logo, as the accounts endpoint gives it (null without one). */
  logo_url?: string | null;
  notes?: string | null;
  balance: string;
  capabilities: { read?: boolean; annotate?: boolean; write: boolean };
  family_managed: boolean;
  owner_id: string | null;
}

export interface BankConnection {
  id: string;
  name: string | null;
  country_code: string | null;
  aspsp_name: string | null;
  status: string | null;
  session_expires_at: string | null;
  pending_account_setup: boolean;
  sync_start_date: string | null;
  credentials_configured: boolean;
  session_valid: boolean;
  session_expired?: boolean;
  needs_authorization?: boolean;
  linked_account_count: number;
  shared_account_count?: number;
  total_accounts_count?: number;
  last_synced_at?: string | null;
  syncing?: boolean;
  external_access_enabled?: boolean;
  latest_sync?: {
    id: string;
    status: string;
    completed_at: string | null;
    failed: boolean;
    error: string | null;
    stats: Record<string, unknown> | null;
  } | null;
}

export interface BankAccount {
  id: string;
  name: string | null;
  iban?: string | null;
  currency: string | null;
  account_type?: string | null;
  product?: string | null;
  linked: boolean;
  source_id?: string | null;
  source_name?: string | null;
  account_id: string | null;
  account_name?: string | null;
  shared_source?: {
    id: string;
    name: string;
    account_name: string | null;
    bank_account_name: string | null;
    bank_item_id: string;
    connection_name: string;
    archived: boolean;
  } | null;
}

export function bankAccountTitle(account: BankAccount): string {
  const shared = account.shared_source;
  if (shared) return evidenceDisplayName(shared.name, shared.account_name, shared.bank_account_name);
  return evidenceDisplayName(account.source_name || account.product, account.account_name, account.name);
}

export interface EnableBankingAspsp {
  name: string;
  country: string;
  logo: string | null;
  beta: boolean;
  psu_types: string[];
  maximum_consent_validity: number | null;
}

export interface SyncRecord {
  id: string;
  status: string;
  syncable_type: string;
  syncable_id: string;
  created_at: string;
  completed_at: string | null;
  failed: boolean;
}

export interface Statement {
  id: string;
  filename?: string | null;
  institution_name_hint?: string | null;
  account_name_hint?: string | null;
  account_id?: string | null;
  period_start_on?: string | null;
  period_end_on?: string | null;
  status?: string | null;
  created_at?: string | null;
}

export interface ResetStatus {
  status: string;
  reset_complete: boolean;
  counts: Record<string, number>;
}

export const SHARE_LABELS: Record<SharePermission, string> = {
  full_control: 'Control total',
  read_write: 'Puede editar',
  read_only: 'Solo lectura',
};

export const BUDGET_SHARE_LABELS: Record<BudgetPermission, string> = {
  read_write: 'Puede editar',
  read_only: 'Solo lectura',
};

/** Rails class of each account type, with the label shown when creating one. */
export const ACCOUNTABLE_TYPES: { value: string; label: string }[] = [
  { value: 'Depository', label: 'Cuenta bancaria' },
  { value: 'CreditCard', label: 'Tarjeta de crédito' },
  { value: 'Investment', label: 'Inversión' },
  { value: 'Crypto', label: 'Cripto' },
  { value: 'Property', label: 'Inmueble' },
  { value: 'Vehicle', label: 'Vehículo' },
  { value: 'Loan', label: 'Préstamo' },
  { value: 'OtherAsset', label: 'Otro activo' },
  { value: 'OtherLiability', label: 'Otra deuda' },
];

// ── SHA-256 (uploads need it; crypto.subtle only exists on HTTPS/localhost) ──

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Pure-JS SHA-256 as lowercase hex; exported for tests. */
export function sha256Hex(data: Uint8Array): string {
  const length = data.length;
  const padded = new Uint8Array(((length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((length * 8) / 2 ** 32));
  view.setUint32(padded.length - 4, (length * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const t1 = (hh + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += hh;
  }
  return Array.from(h, (value) => value.toString(16).padStart(8, '0')).join('');
}

async function digest(data: Uint8Array): Promise<string> {
  if (globalThis.isSecureContext && globalThis.crypto?.subtle) {
    const hash = await crypto.subtle.digest('SHA-256', data as BufferSource);
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  return sha256Hex(data);
}

// ── Service ────────────────────────────────────────────────────

/** Settings operations of accounts, sharing, connections, data and the danger zone. */
@Injectable({ providedIn: 'root' })
export class SettingsAdminApi {
  private readonly api = inject(Api);

  /** Every page of a list operation; cached (see Api.cachedAction), so revisiting a section does not refetch. */
  async all<T>(operation: string, args: Record<string, unknown> = {}): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; page <= 20; page++) {
      const result = await this.api.cachedAction<Paged<T>>(operation, { ...args, page, per_page: 100 });
      items.push(...result.data);
      if (!result.pagination.next_page) break;
    }
    return items;
  }

  /** Access changes are previewed first; the token proves the preview was seen. */
  async accessChange(operation: string, args: Record<string, unknown>): Promise<unknown> {
    const preview = await this.api.action<{ preview_token: string }>('preview_access_change', { operation, ...args });
    return this.api.write(operation, { ...args, preview_token: preview.preview_token });
  }

  // Accounts
  accounts(): Promise<ManagedAccount[]> {
    return this.all<ManagedAccount>('list_accounts');
  }

  createAccount(account: { name: string; balance: string; currency: string; accountable_type: string; subtype?: string; institution_name?: string; opening_balance_date?: string }): Promise<ManagedAccount> {
    return this.api.write('create_account', account);
  }

  updateAccount(id: string, changes: Record<string, unknown>): Promise<ManagedAccount> {
    return this.api.write('update_account', { account_id: id, ...changes });
  }

  setAccountStatus(id: string, changes: { active?: boolean; archived?: boolean }): Promise<unknown> {
    return this.api.write('set_account_status', { account_id: id, ...changes });
  }

  setFinanceInclusion(id: string, included: boolean): Promise<unknown> {
    return this.api.write('set_finance_inclusion', { account_id: id, included });
  }

  setDefaultAccount(id: string | null): Promise<unknown> {
    return this.api.write('set_default_account', { account_id: id });
  }

  accountShares(id: string): Promise<AccountShare[]> {
    return this.all<AccountShare>('list_account_shares', { account_id: id });
  }

  updateAccountShare(accountId: string, userId: string, permission: SharePermission | null): Promise<unknown> {
    return this.accessChange('update_account_share', { account_id: accountId, user_id: userId, permission });
  }

  deleteAccount(accountId: string): Promise<unknown> {
    return this.accessChange('delete_account', { account_id: accountId });
  }

  unlinkAccount(accountId: string): Promise<unknown> {
    return this.accessChange('unlink_account', { account_id: accountId });
  }

  recalculateAccount(accountId: string): Promise<unknown> {
    return this.api.write('recalculate_account', { account_id: accountId });
  }

  // Budget sharing
  budgetShares(): Promise<BudgetShare[]> {
    return this.all<BudgetShare>('list_budget_shares');
  }

  updateBudgetShare(userId: string, permission: BudgetPermission | null): Promise<unknown> {
    return this.accessChange('update_budget_share', { user_id: userId, permission });
  }

  // Bank connections and syncs (Enable Banking -> Bank Evidence)
  bankConnections(): Promise<BankConnection[]> {
    return this.all<BankConnection>('list_bank_connections');
  }

  bankAccounts(bankItemId: string): Promise<BankAccount[]> {
    return this.all<BankAccount>('list_bank_accounts', { bank_item_id: bankItemId });
  }

  createBankConnection(payload: {
    name?: string;
    country_code: string;
    application_id: string;
    client_certificate: string;
    sync_start_date?: string;
  }): Promise<BankConnection> {
    return this.api.post('/enable_banking/connections', payload);
  }

  bankAspsps(bankItemId: string, country?: string): Promise<{ country: string; aspsps: EnableBankingAspsp[] }> {
    const query = country ? `?country=${encodeURIComponent(country)}` : '';
    return this.api.get(`/enable_banking/connections/${encodeURIComponent(bankItemId)}/aspsps${query}`);
  }

  authorizeBank(
    bankItemId: string,
    payload: {
      aspsp_name: string;
      psu_type?: string;
      country_code?: string;
      new_connection?: boolean;
      sync_start_date?: string;
      return_account_id?: string;
      return_source_id?: string;
    },
  ): Promise<{ authorization_url: string; bank_item_id: string }> {
    return this.api.post(`/enable_banking/connections/${encodeURIComponent(bankItemId)}/authorize`, payload);
  }

  reauthorizeBank(
    bankItemId: string,
    payload: { return_source_id?: string; return_account_id?: string } = {},
  ): Promise<{ authorization_url: string; bank_item_id: string }> {
    return this.api.post(`/enable_banking/connections/${encodeURIComponent(bankItemId)}/reauthorize`, payload);
  }

  updateBankConnection(bankItemId: string, changes: { name?: string; sync_start_date?: string | null }): Promise<BankConnection> {
    return this.api.write('update_bank_connection', { bank_item_id: bankItemId, ...changes });
  }

  syncBank(bankItemId: string): Promise<SyncRecord> {
    return this.api.write('sync_bank', { bank_item_id: bankItemId });
  }

  syncFamily(): Promise<SyncRecord> {
    return this.api.write('sync_family');
  }

  linkBankAccount(bankItemId: string, bankAccountId: string, accountId: string): Promise<{ id: string }> {
    return this.api.write('link_bank_account', { bank_item_id: bankItemId, bank_account_id: bankAccountId, account_id: accountId });
  }

  unlinkBankAccount(bankItemId: string, bankAccountId: string): Promise<{ unlinked: boolean; source_id: string | null; evidence_preserved: boolean }> {
    return this.api.write('unlink_bank_account', { bank_item_id: bankItemId, bank_account_id: bankAccountId });
  }

  disconnectBank(bankItemId: string): Promise<unknown> {
    return this.accessChange('disconnect_bank', { bank_item_id: bankItemId });
  }

  async syncs(): Promise<SyncRecord[]> {
    const result = await this.api.action<Paged<SyncRecord>>('list_syncs', { page: 1, per_page: 10 });
    return result.data;
  }

  cancelSync(id: string): Promise<unknown> {
    return this.api.write('cancel_sync', { sync_id: id });
  }

  // Statements
  statements(): Promise<Statement[]> {
    return this.all<Statement>('list_statements');
  }

  deleteStatement(id: string): Promise<unknown> {
    return this.api.write('delete_statement', { statement_id: id });
  }

  // Profile image and danger zone
  /** Uploads a file through /api/v1/files and returns its upload token. */
  async upload(file: File): Promise<string> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('idempotency_key', newIdempotencyKey());
    form.append('sha256', await digest(bytes));
    const result = await this.api.post<{ upload_token: string }>('/files', form);
    return result.upload_token;
  }

  setProfileImage(uploadToken: string | null): Promise<{ attached: boolean }> {
    return this.api.write('set_local_image', { kind: 'profile', upload_token: uploadToken });
  }

  resetFamily(): Promise<{ status: string }> {
    return this.api.delete('/users/reset');
  }

  resetStatus(): Promise<ResetStatus> {
    return this.api.get('/users/reset/status');
  }

  deleteMyAccount(): Promise<unknown> {
    return this.api.delete('/users/me');
  }

  // Android app
  /** The signed APK bundled with this server, if the image ships one. */
  androidRelease(): Promise<AndroidUpdate> {
    return this.api.get('/android/updates/latest');
  }
}

/** Saves text as a file in the browser. */
export function downloadText(filename: string, text: string, type = 'text/csv'): void {
  saveFile(filename, text, type);
}

/** GET /api/v1/android/updates/latest: whether this server bundles the Android app, and which build. */
export interface AndroidUpdate {
  enabled: boolean;
  release: { version_code: number; version_name: string; size: number; sha256: string; min_sdk: number } | null;
}

/**
 * Download link of the bundled APK for a first installation from the browser.
 * It is under /api, so it reaches Rails on the web port and through the dev
 * proxy with the session cookie; later versions update inside the app.
 */
export function androidApkUrl(release: { version_code: number }): string {
  return `${API_BASE}/android/updates/${release.version_code}/apk`;
}

/** "Versión 1.4.0 · 18,2 MB". */
export function androidReleaseLabel(release: { version_name: string; size: number }): string {
  const megabytes = (release.size / 1024 / 1024).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `Versión ${release.version_name} · ${megabytes} MB`;
}
