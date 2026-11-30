import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type QueryParams = Record<string, string | number | boolean | null | undefined>;

export const API_BASE = '/api/v1';

function toParams(query: QueryParams = {}): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params = params.set(key, String(value));
  }
  return params;
}

/** Promise-based client for Relay's /api/v1 (same origin, session cookie + CSRF header). */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  get<T>(path: string, query?: QueryParams): Promise<T> {
    return firstValueFrom(this.http.get<T>(API_BASE + path, { params: toParams(query) }));
  }

  post<T>(path: string, body: unknown = {}): Promise<T> {
    return firstValueFrom(this.http.post<T>(API_BASE + path, body));
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.patch<T>(API_BASE + path, body));
  }

  delete<T>(path: string): Promise<T> {
    return firstValueFrom(this.http.delete<T>(API_BASE + path));
  }

  /** Runs a read-only operation in /api/v1/actions (see Mcp::Catalog). */
  action<T>(operation: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.post<T>(`/actions/${operation}`, { arguments: args });
  }

  /**
   * Runs a write operation in /api/v1/actions. The catalog requires an
   * idempotency key on every write; each user action gets a fresh one.
   */
  write<T>(operation: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.action<T>(operation, { ...args, idempotency_key: newIdempotencyKey() });
  }
}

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
