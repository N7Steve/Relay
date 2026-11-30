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

  /** Runs one of the fixed-contract operations in /api/v1/actions (see Mcp::Catalog). */
  action<T>(operation: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.post<T>(`/actions/${operation}`, { arguments: args });
  }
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
