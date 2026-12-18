import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import {
  BankEvidenceApi,
  type BankEvidenceConnection,
  type BankEvidenceSyncSummary,
  bankEvidenceRenewalRequired,
  CANONICAL_COLUMNS,
  CHANNEL_LABELS,
  type EvidenceBatch,
  type EvidenceFilters,
  type EvidenceRecord,
  type EvidenceRecordDetail,
  type EvidenceSource,
  evidenceSourceTitle,
  MAX_BATCH_ITEMS,
  chunkByDay,
  parseEvidenceCsv,
  parseEvidenceJson,
} from '../core/bank-evidence';
import { Finance } from '../core/finance';
import { formatMoney, minorUnits } from '../core/format';
import { PollTimer } from '../core/poll';
import { Icon } from '../shared/icon';
import { SettingsAdminApi } from './settings/admin-api';
import { ConfirmDialog } from './settings/confirm-dialog';
import { formatDateTime, formatDay } from './settings/shared';

const PER_PAGE = 50;

/** A decimal string in a currency ("45.1" → "45,10 €"). */
function money(value: string | null, currency: string, sign = false): string {
  if (value === null || value === '') return '—';
  return formatMoney(Math.round(Number(value) * minorUnits(currency)), currency, { sign });
}

/**
 * One bank evidence source: its original movements (filters, pages, detail
 * with the raw payload and integrity check), where each batch came from, and
 * management for whoever can manage it. Read-only evidence: nothing here
 * changes Relay movements or balances.
 */
@Component({
  selector: 'relay-bank-evidence',
  imports: [FormsModule, RouterLink, Icon, ConfirmDialog],
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
    h2 { font-size: 16px; font-weight: var(--font-weight-medium); }
    .overview { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); align-items: start; gap: 20px; }
    .overview-balance { display: flex; flex-direction: column; gap: 6px; padding: 16px; border-radius: var(--radius-xl);
      background-color: var(--color-surface-inset); }
    .overview-balance > span { color: var(--text-secondary); font-size: 13px; font-weight: var(--font-weight-medium); }
    .overview-balance strong { font-size: clamp(24px, 4vw, 36px); font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .overview-balance small { color: var(--text-secondary); font-size: 12px; }
    .overview-sync, .connection-settings { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
    .overview-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
    .connection-settings { margin-top: 12px; }
    details .section-summary { color: var(--text-primary); font-size: 14px; font-weight: var(--font-weight-medium); margin-bottom: 0; }
    @media (max-width: 720px) { .overview { grid-template-columns: minmax(0, 1fr); gap: 12px; } }
    .filters { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; align-items: end; }
    .filters .search { grid-column: span 2; }
    @media (max-width: 640px) { .filters .search { grid-column: auto; } }
    .filter-actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
    .records { display: flex; flex-direction: column; margin: 0 -16px; border-top: 1px solid var(--border-primary); }
    .record { display: grid; grid-template-columns: 96px minmax(0, 1fr) auto; gap: 12px; align-items: center; width: 100%;
      padding: 10px 16px; border: 0; border-bottom: 1px solid var(--border-primary); text-align: left; color: inherit;
      background: none; cursor: pointer; font: inherit; }
    .record:hover, .record[aria-expanded='true'] { background-color: var(--color-container-hover); }
    .record time { font-size: 13px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
    .record .text { display: flex; flex-direction: column; min-width: 0; }
    .record .text strong { font-weight: var(--font-weight-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .record .text small { font-size: 12px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .amount { font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .amount--credit { color: var(--color-success); }
    @media (max-width: 640px) { .record { grid-template-columns: minmax(0, 1fr) auto; } .record time { grid-column: 1 / -1; } }
    .detail { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--border-primary);
      background-color: var(--color-surface-inset); }
    .kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px 16px; margin: 0; }
    .kv div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .kv dt { font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-subdued); }
    .kv dd { margin: 0; font-size: 13px; overflow-wrap: anywhere; white-space: pre-line; }
    .mono { font-family: var(--font-mono); font-size: 12px; }
    pre { margin: 0; padding: 10px 12px; max-height: 260px; overflow: auto; border-radius: 8px; font-family: var(--font-mono); font-size: 12px;
      background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
    .more { display: flex; justify-content: center; padding-top: 12px; }
    .batch { display: flex; flex-direction: column; gap: 2px; padding: 10px 0; border-top: 1px solid var(--border-primary); font-size: 13px; }
    .batch:first-of-type { border-top: 0; }
    .batch small { color: var(--text-secondary); }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .fields .wide { grid-column: 1 / -1; }
    @media (max-width: 720px) { .fields { grid-template-columns: minmax(0, 1fr); } }
    .actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
    .columns { font-family: var(--font-mono); font-size: 12px; overflow-wrap: anywhere; }
    .inline-form { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
    .inline-form .form-field { flex: 1 1 240px; }
    .empty { color: var(--text-secondary); font-size: 14px; padding: 8px 0; }
    .ok { color: var(--color-success); }
    .warn { color: var(--color-warning); }
    .danger { color: var(--color-destructive); }
    .ok relay-icon, .warn relay-icon, .danger relay-icon { vertical-align: -2px; }
    .conn-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .conn-badge { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: var(--font-weight-medium); }
    .conn-badge--ok { color: var(--color-success); background-color: color-mix(in oklab, var(--color-success) 13%, transparent); }
    .conn-badge--warn { color: var(--color-warning); background-color: color-mix(in oklab, var(--color-warning) 13%, transparent); }
    .conn-badge--danger { color: var(--color-destructive); background-color: color-mix(in oklab, var(--color-destructive) 13%, transparent); }
    .record-pending { padding: 0 6px; margin-right: 4px; font-size: 11px; }
    .conn-badge--muted { color: var(--text-secondary); background-color: var(--color-surface-inset); }
    .conn-controls { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-top: 8px; border-top: 1px solid var(--border-primary); }
    details summary { cursor: pointer; font-size: 13px; color: var(--text-secondary); margin-bottom: 8px; }
  `,
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Evidencia bancaria</p>
        @if (source(); as current) {
          <h1>{{ evidenceTitle(current) }}</h1>
          <p class="muted">
            {{ current.institution_name || 'Fuente manual' }} · {{ current.currency }}
            @if (current.account_name && current.account_name !== evidenceTitle(current)) { · {{ current.account_name }} }
            @if (current.archived) { · Archivada }
          </p>
        } @else {
          <h1 class="skeleton skeleton-inline">&nbsp;</h1>
        }
      </div>
      <a class="button button--secondary" routerLink="/settings" [queryParams]="{ section: 'bank_evidence' }"><relay-icon name="arrow-left" />Fuentes</a>
    </header>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }
    @if (notice(); as message) {
      <p class="alert alert--ok" role="status"><relay-icon name="circle-check" />{{ message }}</p>
    }

    @if (source(); as current) {
      <section class="card overview">
        <div class="overview-balance">
          <span>Saldo informado por el banco</span>
          @if (current.latest_balance; as balance) {
            <strong>{{ money(balance.amount, balance.currency) }}</strong>
            <small>{{ balance.date ? day(balance.date) : 'Sin fecha de saldo' }} · {{ balanceOrigin(balance.origin) }}</small>
          } @else {
            <strong>No disponible</strong>
          }
          <small>{{ current.records_count.toLocaleString('es-ES') }} movimientos guardados
            @if (current.first_booked_on) { · {{ period(current) }} }
          </small>
        </div>

        @if (current.bank_connection; as conn) {
          <div class="overview-sync">
            <div class="conn-head">
              <h2>Última sincronización</h2>
              @let status = connectionStatus(conn);
              <span [class]="'conn-badge conn-badge--' + status.tone"><relay-icon [name]="status.icon" />{{ status.label }}</span>
            </div>
            <p class="muted small">
              {{ syncOutcome(conn.latest_sync) }}
              @if (conn.latest_sync; as sync) {
                · {{ dateTime(sync.failed_at || sync.completed_at || sync.created_at) }}
              }
            </p>
            @if (conn.latest_sync?.stats?.account_result; as result) {
              <p class="muted small">
                @if (result.outcome === 'failed') { No se completó la descarga de esta cuenta. }
                @else if (result.outcome === 'partial') { Se guardó una parte de los movimientos de esta cuenta. }
                @else { Se completó la descarga de esta cuenta. }
                @if (result.received_count !== undefined && result.outcome !== 'failed') {
                  {{ result.received_count }} recibidos · {{ result.inserted_count ?? 0 }} nuevos · {{ result.duplicate_count ?? 0 }} ya guardados.
                }
                @if (result.balance_available === false) { Saldo no disponible en esta consulta. }
                @if (result.http_status) { HTTP {{ result.http_status }}{{ result.provider_error?.error ? ' · ' + result.provider_error?.error : '' }}. }
              </p>
            }
            @if (conn.latest_sync?.stats?.overlapping) {
              <p class="muted small">Coincidió con otra sincronización de esta conexión.</p>
            }
            @if (conn.latest_sync?.failed) {
              <p class="alert alert--error" role="alert">{{ conn.latest_sync?.error || 'La última sincronización no se completó.' }}</p>
            }
            @if (!conn.external_access_enabled) {
              <p class="muted small">Activa la sincronización bancaria en <a routerLink="/settings" [queryParams]="{ section: 'system' }">Conexiones y sistema</a> para consultar el banco.</p>
            } @else if (renewalRequired(conn)) {
              <p class="muted small">Renueva el consentimiento en el banco para descargar nuevos movimientos.</p>
            } @else if (conn.needs_authorization) {
              <p class="muted small">Relay tiene una alerta previa. Comprueba el acceso con el consentimiento actual.</p>
            }

            @if (conn.can_manage_connection && !current.archived) {
              <div class="overview-actions">
                @if (renewalRequired(conn)) {
                  <button type="button" class="button button--primary" [disabled]="busy() || conn.syncing || !conn.external_access_enabled" (click)="reauthorizeBank(conn)">
                    <relay-icon name="refresh-cw" />Reautorizar acceso
                  </button>
                } @else {
                  <button type="button" class="button button--primary" [disabled]="busy() || conn.syncing || !conn.external_access_enabled" (click)="syncNow()">
                    <relay-icon name="refresh-cw" />{{ conn.needs_authorization ? 'Comprobar acceso y descargar' : conn.latest_sync?.failed ? 'Reintentar sincronización' : 'Sincronizar ahora' }}
                  </button>
                }
              </div>
            }
          </div>
        } @else {
          <div class="overview-sync">
            <h2>Último lote recibido</h2>
            <p class="muted small">{{ current.last_ingested_at ? dateTime(current.last_ingested_at) : 'Sin lotes' }}</p>
            @if (current.capabilities.manage && !current.archived && current.account_id) {
              <div class="overview-actions">
                <a class="button button--primary" routerLink="/settings" [queryParams]="{ section: 'bank_evidence', account_id: current.account_id }">
                  <relay-icon name="landmark" />Conectar banco
                </a>
              </div>
            }
          </div>
        }
      </section>

      <section class="card">
        <div class="conn-head"><h2>{{ filtered() ? 'Movimientos del banco' : 'Últimos movimientos del banco' }}</h2><p class="muted small">{{ resultLabel() }}</p></div>
        <details>
          <summary>Filtrar movimientos</summary>
          <form class="filters" (ngSubmit)="search()">
          <label class="form-field search"><span class="form-field__label">Concepto, contraparte o referencia</span>
            <input class="form-field__input" name="search" maxlength="200" [(ngModel)]="filters.search" /></label>
          <label class="form-field"><span class="form-field__label">Desde</span>
            <input class="form-field__input" type="date" name="start" [(ngModel)]="filters.start_date" /></label>
          <label class="form-field"><span class="form-field__label">Hasta</span>
            <input class="form-field__input" type="date" name="end" [(ngModel)]="filters.end_date" /></label>
          <label class="form-field"><span class="form-field__label">Importe mínimo</span>
            <input class="form-field__input" inputmode="decimal" name="min" [(ngModel)]="filters.min_amount" /></label>
          <label class="form-field"><span class="form-field__label">Importe máximo</span>
            <input class="form-field__input" inputmode="decimal" name="max" [(ngModel)]="filters.max_amount" /></label>
          <label class="form-field"><span class="form-field__label">Dirección</span>
            <select class="form-field__input" name="direction" [(ngModel)]="filters.direction">
              <option value="">Entradas y salidas</option>
              <option value="credit">Entradas</option>
              <option value="debit">Salidas</option>
            </select>
          </label>
          <label class="form-field"><span class="form-field__label">Orden</span>
            <select class="form-field__input" name="order" [(ngModel)]="filters.order">
              <option value="desc">Más recientes primero</option>
              <option value="asc">Más antiguos primero</option>
            </select>
          </label>
          <div class="filter-actions">
            <button type="button" class="button button--secondary" (click)="reset()">Limpiar</button>
            <button type="submit" class="button button--primary" [disabled]="loading()"><relay-icon name="search" />Buscar</button>
          </div>
          </form>
        </details>

        <div class="records">
          @for (record of records(); track record.id) {
            <button type="button" class="record" [attr.aria-expanded]="open()?.id === record.id" (click)="toggle(record)">
              <time>{{ day(record.booked_on) }}</time>
              <span class="text">
                <strong>{{ record.counterparty_name || record.description || record.remittance_information || 'Sin concepto' }}</strong>
                <small>
                  @if (record.pending) { <span class="conn-badge conn-badge--warn record-pending">En espera</span> }
                  {{ secondary(record) }}
                </small>
              </span>
              <span class="amount" [class.amount--credit]="record.direction === 'credit'">
                {{ record.direction === 'credit' ? '+' : '−' }}{{ amount(record.amount, record.currency) }}
              </span>
            </button>
            @if (open(); as detail) {
              @if (detail.id === record.id) {
                <div class="detail motion-expand" animate.leave="motion-collapse">
                  <dl class="kv">
                    <div><dt>Fecha contable</dt><dd>{{ day(detail.booked_on) }}</dd></div>
                    <div><dt>Fecha valor</dt><dd>{{ day(detail.value_date) }}</dd></div>
                    <div><dt>Importe</dt><dd>{{ amount(detail.amount, detail.currency) }} ({{ detail.direction === 'credit' ? 'entrada' : 'salida' }})</dd></div>
                    <div><dt>Importe en Relay (signo contable)</dt><dd>{{ detail.ledger_amount }} {{ detail.currency }}</dd></div>
                    <div><dt>Saldo tras el movimiento</dt><dd>{{ money(detail.balance_after, detail.currency) }}</dd></div>
                    @if (detail.original_amount) {
                      <div><dt>Importe original</dt><dd>{{ detail.original_amount }} {{ detail.original_currency }} · tipo {{ detail.exchange_rate ?? '—' }}</dd></div>
                    }
                    <div><dt>Contraparte</dt><dd>{{ detail.counterparty_name ?? '—' }}{{ detail.counterparty_account ? ' · ' + detail.counterparty_account : '' }}</dd></div>
                    <div><dt>Concepto</dt><dd>{{ detail.description ?? '—' }}</dd></div>
                    <div><dt>Información de remesa</dt><dd>{{ detail.remittance_information ?? '—' }}</dd></div>
                    <div><dt>Referencia</dt><dd>{{ detail.bank_reference ?? '—' }}</dd></div>
                    <div><dt>Código bancario · MCC</dt><dd>{{ detail.bank_transaction_code ?? '—' }} · {{ detail.merchant_category_code ?? '—' }}</dd></div>
                    <div><dt>Procedencia</dt><dd>{{ provenance(detail.batch) }}</dd></div>
                    <div><dt>Integridad</dt><dd>
                      @if (detail.integrity.content_digest_verified) {
                        <span class="ok"><relay-icon name="shield-check" /> Contenido verificado</span>
                      } @else {
                        <span class="warn"><relay-icon name="circle-alert" /> El contenido no coincide con su huella</span>
                      }
                    </dd></div>
                    <div><dt>Huella SHA-256</dt><dd class="mono">{{ detail.content_digest }}</dd></div>
                  </dl>
                  @if (detail.raw) {
                    <details>
                      <summary>Datos originales recibidos</summary>
                      <pre>{{ json(detail.raw) }}</pre>
                    </details>
                  }
                </div>
              }
            }
          } @empty {
            @if (!loading()) {
              <p class="empty" style="padding: 14px 16px">{{ filtered() ? 'No hay movimientos con estos filtros.' : 'Todavía no hay movimientos guardados.' }}</p>
            }
          }
        </div>
        @if (nextPage()) {
          <div class="more"><button type="button" class="button button--secondary" [disabled]="loading()" (click)="more()">Cargar más</button></div>
        }
      </section>

      @if (current.bank_connection; as conn) {
        <details class="card">
          <summary class="section-summary">Configuración de la conexión bancaria</summary>
          <div class="connection-settings">
            <div>
              <h2>{{ conn.aspsp_name || 'Enable Banking' }}</h2>
              <p class="muted small">{{ conn.bank_account_name || 'Cuenta bancaria' }}{{ conn.iban ? ' · •••• ' + conn.iban.slice(-4) : '' }}</p>
            </div>
            <dl class="kv">
              <div><dt>Caducidad del consentimiento</dt><dd>{{ conn.session_expires_at ? day(conn.session_expires_at) : '—' }}</dd></div>
              <div><dt>Último lote recibido</dt><dd>{{ current.last_ingested_at ? dateTime(current.last_ingested_at) : 'Sin lotes' }}</dd></div>
              @if (current.account_id) {
                <div><dt>Cuenta de Relay</dt><dd><a [routerLink]="['/accounts', current.account_id]">{{ current.account_name }}</a></dd></div>
              }
            </dl>
            @if (conn.can_manage_connection) {
              <div class="conn-controls">
                <form class="inline-form" (ngSubmit)="saveSyncStartDate(conn)">
                  <label class="form-field"><span class="form-field__label">Fecha inicial de descarga</span>
                    <input class="form-field__input" type="date" name="sync_start_date" [(ngModel)]="syncStartDate" /></label>
                  <button type="submit" class="button button--secondary" [disabled]="busy()">Guardar fecha</button>
                </form>
                <div class="actions">
                  @if (!renewalRequired(conn) && (conn.needs_authorization || isExpiringSoon(conn.session_expires_at))) {
                    <button type="button" class="button button--secondary" [disabled]="busy() || !conn.external_access_enabled" (click)="reauthorizeBank(conn)">Reautorizar acceso</button>
                  }
                  <button type="button" class="button button--outline-danger" [disabled]="busy()" (click)="detaching.set(true)">
                    <relay-icon name="unlink" />Desvincular banco
                  </button>
                </div>
              </div>
            }
          </div>
        </details>
      }

      @if (current.capabilities.manage && !current.archived) {
        <section class="card">
          <h2>Añadir movimientos</h2>
          <p class="muted small">CSV con cabecera (separado por comas, punto y coma o tabuladores) o JSON con la lista de movimientos.
            Columnas obligatorias: <span class="columns">booked_on, amount</span>. Opcionales:
            <span class="columns">{{ optionalColumns }}</span>. Sin columna <span class="columns">direction</span>, un importe negativo es una salida.
            Las líneas ya guardadas se reconocen y no se duplican, así que puedes volver a enviar extractos que se solapen.</p>
          <form class="inline-form" (ngSubmit)="ingest(file)">
            <label class="form-field"><span class="form-field__label">Archivo</span>
              <input #file class="form-field__input" type="file" name="file" accept=".csv,.txt,.json" (change)="picked.set(!!file.files?.length)" /></label>
            <button type="submit" class="button button--primary" [disabled]="busy() || !picked()"><relay-icon name="upload" />Añadir</button>
          </form>
          @if (warnings().length) {
            <ul class="muted small">
              @for (warning of warnings(); track $index) { <li>{{ warning }}</li> }
            </ul>
          }
        </section>
      }

      <section class="card">
        <h2>Procedencia</h2>
        @for (batch of batches(); track batch.id) {
          <div class="batch">
            <strong>{{ dateTime(batch.created_at) }} · {{ provenance(batch) }}</strong>
            <small>{{ batch.received_count }} recibidos · {{ batch.inserted_count }} nuevos · {{ batch.duplicate_count }} ya conocidos
              @if (batch.differing_count) { ({{ batch.differing_count }} con datos distintos, conservado el original) }
              @if (batch.first_booked_on) { · {{ day(batch.first_booked_on) }} – {{ day(batch.last_booked_on) }} }
              @if (batch.balance_amount !== null) { · saldo del banco {{ money(batch.balance_amount, current.currency) }} el {{ day(batch.balance_date) }} }
            </small>
          </div>
        } @empty {
          <p class="empty">Todavía no se ha añadido ningún movimiento.</p>
        }
      </section>

      @if (current.capabilities.manage) {
        <section class="card">
          <h2>Fuente</h2>
          <form class="fields" (ngSubmit)="save()">
            <label class="form-field"><span class="form-field__label">Nombre</span>
              <input class="form-field__input" name="name" maxlength="120" required [(ngModel)]="edit.name" /></label>
            <label class="form-field"><span class="form-field__label">Cuenta de Relay</span>
              <select class="form-field__input" name="account" [(ngModel)]="edit.account_id">
                <option value="">Sin vincular</option>
                @for (account of linkable(); track account.id) {
                  <option [value]="account.id">{{ account.name }}</option>
                }
              </select>
            </label>
            <label class="form-field"><span class="form-field__label">Entidad</span>
              <input class="form-field__input" name="institution" maxlength="120" [(ngModel)]="edit.institution_name" /></label>
            <label class="form-field"><span class="form-field__label">Identificador</span>
              <input class="form-field__input" name="identifier" maxlength="64" [(ngModel)]="edit.account_identifier" /></label>
            <p class="muted small wide">Vincular o desvincular solo cambia quién puede consultar la evidencia; la cuenta y sus movimientos no cambian.
              Una fuente sin vincular solo la ve quien la creó.</p>
            <div class="actions wide">
              <button type="button" class="button button--outline-danger" [disabled]="busy()" (click)="deleting.set(true)"><relay-icon name="trash-2" />Eliminar</button>
              <button type="button" class="button button--outline" [disabled]="busy()" (click)="archive(!current.archived)">
                <relay-icon name="archive" />{{ current.archived ? 'Reactivar' : 'Archivar' }}</button>
              <button type="submit" class="button button--primary" [disabled]="busy() || !edit.name.trim()"><relay-icon name="circle-check" />Guardar</button>
            </div>
          </form>
        </section>
      }

      @if (deleting()) {
        <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar la fuente y su evidencia?" action="Eliminar" [phrase]="current.name"
          [busy]="busy()" [body]="'Se borrarán ' + current.records_count + ' movimientos bancarios y su procedencia. Tus movimientos y saldos de Relay no cambian. Solo se puede recuperar desde una copia de seguridad.'"
          (confirmed)="remove()" (cancelled)="deleting.set(false)" />
      }
      @if (detaching() && current.bank_connection; as conn) {
        <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Desvincular de Enable Banking?" action="Desvincular" [phrase]="conn.aspsp_name || current.name"
          [busy]="busy()" body="Esta fuente dejará de recibir descargas automáticas de Enable Banking. Todo el histórico de movimientos bancarios adquirido se conserva intacto."
          (confirmed)="detachBank(conn)" (cancelled)="detaching.set(false)" />
      }
    }
  `,
})
export class BankEvidencePage {
  readonly id = input.required<string>();
  private readonly evidence = inject(BankEvidenceApi);
  private readonly admin = inject(SettingsAdminApi);
  private readonly finance = inject(Finance);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly syncPoll = new PollTimer();
  protected readonly source = signal<EvidenceSource | null>(null);
  protected readonly records = signal<EvidenceRecord[]>([]);
  protected readonly total = signal(0);
  protected readonly nextPage = signal<number | null>(null);
  protected readonly batches = signal<EvidenceBatch[]>([]);
  protected readonly open = signal<EvidenceRecordDetail | null>(null);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly warnings = signal<string[]>([]);
  protected readonly picked = signal(false);
  protected readonly deleting = signal(false);
  protected readonly detaching = signal(false);
  protected syncStartDate = '';
  protected readonly optionalColumns = CANONICAL_COLUMNS.filter((column) => !['booked_on', 'amount'].includes(column)).join(', ');
  protected readonly linkable = computed(() =>
    this.finance.allAccounts().filter((account) => account.capabilities.write || account.id === this.source()?.account_id),
  );
  protected readonly resultLabel = computed(() => {
    if (this.loading() && !this.records().length) return 'Buscando…';
    const count = this.total();
    return `${count.toLocaleString('es-ES')} ${count === 1 ? 'movimiento' : 'movimientos'}`;
  });
  protected filters: EvidenceFilters = { order: 'desc' };
  protected edit = { name: '', account_id: '', institution_name: '', account_identifier: '' };
  protected readonly day = formatDay;
  protected readonly dateTime = formatDateTime;
  protected readonly money = money;
  private applied: EvidenceFilters = { order: 'desc' };

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    const params = this.route.snapshot.queryParamMap;
    if (params.get('bank_reauthorized')) this.notice.set('Consentimiento renovado. La sincronización de evidencia está en marcha.');
    if (params.get('bank_error')) this.error.set(params.get('bank_error'));
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.syncPoll.cancel();
        this.filters = { order: 'desc' };
        this.applied = { order: 'desc' };
        this.source.set(null);
        this.records.set([]);
        this.open.set(null);
        void this.reload().then(() => {
          if (id === this.id() && this.source()?.bank_connection?.syncing) this.watchSync(id);
        });
      });
    });
  }

  protected filtered(): boolean {
    return this.applied.order === 'asc' || Object.entries(this.applied).some(([key, value]) => key !== 'order' && !!value?.trim());
  }

  protected balanceOrigin(origin: 'record' | 'batch' | 'provider'): string {
    return { record: 'Tras un movimiento', batch: 'Saldo del lote', provider: 'Enable Banking' }[origin];
  }

  protected syncOutcome(sync: BankEvidenceSyncSummary | null): string {
    if (!sync) return 'Sin sincronizar';
    if (sync.status === 'pending') return 'En cola';
    if (sync.status === 'syncing') return 'En curso';
    if (sync.stats?.outcome === 'partial') return 'Parcial';
    if (sync.failed) return 'Fallida';
    if (sync.status === 'completed') return sync.stats?.outcome ? 'Completada' : 'Sin detalle de descarga';
    return 'Interrumpida';
  }

  protected isExpiringSoon(expiresAt: string | null): boolean {
    if (!expiresAt) return false;
    const ms = new Date(expiresAt).getTime() - Date.now();
    return ms > 0 && ms <= 14 * 86_400_000;
  }

  protected readonly renewalRequired = bankEvidenceRenewalRequired;
  protected readonly evidenceTitle = evidenceSourceTitle;

  protected connectionStatus(conn: BankEvidenceConnection): { label: string; icon: string; tone: 'ok' | 'warn' | 'danger' | 'muted' } {
    if (!conn.external_access_enabled) return { label: 'Acceso externo desactivado', icon: 'circle-x', tone: 'muted' };
    if (conn.syncing) return { label: 'Sincronizando', icon: 'refresh-cw', tone: 'warn' };
    if (this.renewalRequired(conn)) return { label: 'Reautorización necesaria', icon: 'circle-alert', tone: 'danger' };
    if (conn.needs_authorization) return { label: 'Acceso pendiente de comprobar', icon: 'circle-alert', tone: 'warn' };
    if (conn.latest_sync?.failed) return { label: 'Error en última sincronización', icon: 'circle-alert', tone: 'danger' };
    if (this.isExpiringSoon(conn.session_expires_at)) return { label: 'Caduca pronto', icon: 'clock', tone: 'warn' };
    return { label: 'Conectado', icon: 'circle-check', tone: 'ok' };
  }

  protected async syncNow(): Promise<void> {
    const current = this.source();
    if (!current) return;
    await this.run(async () => {
      await this.evidence.syncSource(current.id);
      await this.reload();
      if (current.id === this.id() && this.source()?.bank_connection?.syncing) this.watchSync(current.id);
      return 'Sincronización de evidencia solicitada';
    });
  }

  private watchSync(id: string, attempt = 0): void {
    this.syncPoll.schedule(async () => {
      const source = await this.evidence.source(id).catch(() => null);
      if (!this.syncPoll.active || id !== this.id()) return;
      if ((!source || source.bank_connection?.syncing) && attempt < 59) {
        if (source) this.source.set(source);
        this.watchSync(id, attempt + 1);
      } else if (source) {
        await this.reload(source);
      }
    }, 2000);
  }

  protected async saveSyncStartDate(conn: BankEvidenceConnection): Promise<void> {
    await this.run(async () => {
      await this.admin.updateBankConnection(conn.bank_item_id, { sync_start_date: this.syncStartDate || null });
      await this.reload();
      return 'Fecha inicial de descarga guardada. Se aplicará en la próxima sincronización.';
    });
  }

  protected async reauthorizeBank(conn: BankEvidenceConnection): Promise<void> {
    const current = this.source();
    await this.run(async () => {
      const result = await this.admin.reauthorizeBank(conn.bank_item_id, { ...(current ? { return_source_id: current.id } : {}) });
      window.location.assign(result.authorization_url);
      return null;
    });
  }

  protected async detachBank(conn: BankEvidenceConnection): Promise<void> {
    await this.run(async () => {
      await this.admin.unlinkBankAccount(conn.bank_item_id, conn.bank_account_id);
      this.detaching.set(false);
      await this.reload();
      return 'Banco desvinculado. Todo el histórico de evidencia adquirido se conserva.';
    });
  }

  protected amount(value: string, currency: string): string {
    return money(value, currency);
  }

  protected period(source: EvidenceSource): string {
    return source.first_booked_on ? `${formatDay(source.first_booked_on)} – ${formatDay(source.last_booked_on)}` : '—';
  }

  protected secondary(record: EvidenceRecord): string {
    const parts = [record.counterparty_name ? record.description : null, record.remittance_information, record.bank_reference]
      .filter((part): part is string => !!part)
      .map((part) => part.replace(/\n/g, ' · '));
    return parts.join(' · ') || ' ';
  }

  protected provenance(batch: EvidenceBatch): string {
    const who = batch.submitted_by_name ?? 'usuario eliminado';
    const via = batch.channel === 'web' ? CHANNEL_LABELS.web : `${CHANNEL_LABELS[batch.channel]}${batch.credential_label ? ` «${batch.credential_label}»` : ''}`;
    return [batch.origin, `${via} · ${who}`].filter(Boolean).join(' · ');
  }

  protected json(value: unknown): string {
    return JSON.stringify(value, null, 2);
  }

  protected async search(): Promise<void> {
    this.applied = { ...this.filters };
    this.open.set(null);
    await this.page(1, true);
  }

  protected async reset(): Promise<void> {
    this.filters = { order: 'desc' };
    await this.search();
  }

  protected async more(): Promise<void> {
    const next = this.nextPage();
    if (next) await this.page(next, false);
  }

  protected async toggle(record: EvidenceRecord): Promise<void> {
    if (this.open()?.id === record.id) {
      this.open.set(null);
      return;
    }
    try {
      this.open.set(await this.evidence.record(record.id));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected async ingest(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    const current = this.source();
    if (!file || !current) return;
    await this.run(async () => {
      const text = await file.text();
      const parsed = file.name.toLowerCase().endsWith('.json') ? parseEvidenceJson(text) : parseEvidenceCsv(text);
      this.warnings.set(parsed.errors);
      if (!parsed.items.length) throw new Error('El archivo no contiene movimientos válidos');
      const unreadable = parsed.errors.filter((message) => message.startsWith('Línea'));
      if (unreadable.length) throw new Error(`Corrige ${unreadable.length === 1 ? 'la línea indicada' : 'las líneas indicadas'}; no se ha añadido nada`);
      const chunks = chunkByDay(parsed.items);
      if (!chunks) throw new Error(`Un mismo día tiene más de ${MAX_BATCH_ITEMS} movimientos; divide el archivo`);
      let inserted = 0;
      let duplicates = 0;
      for (const chunk of chunks) {
        const batch = await this.evidence.ingest(current.id, chunk, file.name);
        inserted += batch.inserted_count;
        duplicates += batch.duplicate_count;
      }
      input.value = '';
      this.picked.set(false);
      await this.reload();
      return `${inserted} ${inserted === 1 ? 'movimiento nuevo' : 'movimientos nuevos'}${duplicates ? `, ${duplicates} ya estaban guardados` : ''}`;
    });
  }

  protected async save(): Promise<void> {
    const current = this.source();
    if (!current) return;
    const text = (value: string) => value.trim() || null;
    await this.run(async () => {
      const changes: Record<string, unknown> = {
        name: this.edit.name.trim(),
        institution_name: text(this.edit.institution_name) ?? '',
        account_identifier: text(this.edit.account_identifier) ?? '',
      };
      if ((this.edit.account_id || null) !== current.account_id) changes['account_id'] = this.edit.account_id || null;
      await this.evidence.update(current.id, changes);
      await this.reload();
      return 'Fuente guardada';
    });
  }

  protected async archive(archived: boolean): Promise<void> {
    const current = this.source();
    if (!current) return;
    await this.run(async () => {
      await this.evidence.update(current.id, { archived });
      await this.reload();
      return archived ? 'Fuente archivada: conserva su evidencia y no admite más movimientos' : 'Fuente reactivada';
    });
  }

  protected async remove(): Promise<void> {
    const current = this.source();
    if (!current) return;
    const ok = await this.run(async () => {
      await this.evidence.remove(current.id);
      return null;
    });
    if (ok) await this.router.navigate(['/settings'], { queryParams: { section: 'bank_evidence' } });
  }

  private async run(action: () => Promise<string | null>): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const message = await action();
      if (message) this.notice.set(message);
      return true;
    } catch (err) {
      this.error.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private async reload(loadedSource?: EvidenceSource): Promise<void> {
    const id = this.id();
    try {
      const [source, batches] = await Promise.all([loadedSource ?? this.evidence.source(id), this.evidence.batches(id)]);
      if (id !== this.id() || !this.syncPoll.active) return;
      this.source.set(source);
      this.batches.set(batches.data);
      this.edit = {
        name: source.name,
        account_id: source.account_id ?? '',
        institution_name: source.institution_name ?? '',
        account_identifier: source.account_identifier ?? '',
      };
      this.syncStartDate = source.bank_connection?.sync_start_date ?? '';
      await this.page(1, true);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private async page(page: number, replace: boolean): Promise<void> {
    const id = this.id();
    this.loading.set(true);
    try {
      const result = await this.evidence.search(id, this.applied, page, PER_PAGE);
      if (id !== this.id() || !this.syncPoll.active) return;
      this.records.set(replace ? result.data : [...this.records(), ...result.data]);
      this.total.set(result.pagination.total_count);
      this.nextPage.set(result.pagination.next_page);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }
}
