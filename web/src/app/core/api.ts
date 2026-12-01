import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type QueryParams = Record<string, string | number | boolean | readonly string[] | null | undefined>;

export const API_BASE = '/api/v1';

function toParams(query: QueryParams = {}): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    // Arrays go as Rails expects them: key[]=a&key[]=b.
    if (Array.isArray(value)) {
      for (const item of value) params = params.append(`${key}[]`, item);
      continue;
    }
    params = params.set(key, String(value));
  }
  return params;
}

/** Promise-based client for Relay's /api/v1 (same origin, session cookie + CSRF header). */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);
  /** Reads kept by `cachedGet`/`cachedAction`, by request. Any write clears them all. */
  private readonly cache = new Map<string, { at: number; value: Promise<unknown> }>();

  get<T>(path: string, query?: QueryParams): Promise<T> {
    return firstValueFrom(this.http.get<T>(API_BASE + path, { params: toParams(query) }));
  }

  post<T>(path: string, body: unknown = {}): Promise<T> {
    return this.mutate(firstValueFrom(this.http.post<T>(API_BASE + path, body)));
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return this.mutate(firstValueFrom(this.http.patch<T>(API_BASE + path, body)));
  }

  delete<T>(path: string): Promise<T> {
    return this.mutate(firstValueFrom(this.http.delete<T>(API_BASE + path)));
  }

  /** Runs a read-only operation in /api/v1/actions (see Mcp::Catalog). */
  action<T>(operation: string, args: Record<string, unknown> = {}): Promise<T> {
    const request = firstValueFrom(this.http.post<T>(`${API_BASE}/actions/${operation}`, { arguments: args }));
    return 'idempotency_key' in args ? this.mutate(request) : request;
  }

  /**
   * Runs a write operation in /api/v1/actions. The catalog requires an
   * idempotency key on every write; each user action gets a fresh one.
   */
  write<T>(operation: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.action<T>(operation, { ...args, idempotency_key: newIdempotencyKey() });
  }

  /**
   * `get`, answered from memory for `ttl` ms so moving between screens (the
   * settings sections, for instance) neither refetches nor flashes a skeleton.
   * Any write through this client clears the cache, so the app never shows
   * figures older than its own last change.
   */
  cachedGet<T>(path: string, query?: QueryParams, ttl = CACHE_TTL): Promise<T> {
    return this.remember(`GET ${path} ${JSON.stringify(query ?? {})}`, ttl, () => this.get<T>(path, query));
  }

  /** `action` for read operations, cached like `cachedGet`. */
  cachedAction<T>(operation: string, args: Record<string, unknown> = {}, ttl = CACHE_TTL): Promise<T> {
    return this.remember(`ACTION ${operation} ${JSON.stringify(args)}`, ttl, () => this.action<T>(operation, args));
  }

  /** Drops every cached read (sign-out, or data changed elsewhere). */
  invalidate(): void {
    this.cache.clear();
  }

  private remember<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T>;
    const value = load();
    const entry = { at: Date.now(), value };
    this.cache.set(key, entry);
    // Failures are not remembered: the next visit asks again.
    value.catch(() => {
      if (this.cache.get(key) === entry) this.cache.delete(key);
    });
    return value;
  }

  private mutate<T>(request: Promise<T>): Promise<T> {
    // Cleared before and after: reads started while the write runs are not kept either.
    this.cache.clear();
    return request.finally(() => this.cache.clear());
  }
}

/** How long a cached read stays fresh. */
export const CACHE_TTL = 5 * 60_000;

export function newIdempotencyKey(): string {
  // randomUUID needs a secure context; Relay is often served over plain HTTP on the LAN.
  if (typeof globalThis.crypto?.randomUUID === 'function' && globalThis.isSecureContext) {
    return `web-${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return `web-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

interface ApiErrorBody {
  error?: string;
  message?: string;
  errors?: string[];
}

/** Human-readable message from an API or network error. */
export function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as ApiErrorBody | null;
    if (body && typeof body === 'object' && body.message) return body.message;
    if (err.status === 0) return 'No se pudo contactar con Relay. Revisa la conexión.';
    return `Error ${err.status}`;
  }
  return err instanceof Error ? err.message : 'Error inesperado';
}

export function errorStatus(err: unknown): number | null {
  return err instanceof HttpErrorResponse ? err.status : null;
}
