import { Component, type ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { BankEvidenceApi, type EvidenceSource, bankEvidenceRenewalRequired, evidenceSourceTitle } from '../../core/bank-evidence';
import { Icon } from '../../shared/icon';
import {
  type BankAccount,
  type BankConnection,
  type EnableBankingAspsp,
  type ManagedAccount,
  SettingsAdminApi,
  bankAccountTitle,
} from './admin-api';
import { ConfirmDialog } from './confirm-dialog';
import { Feedback, SECTION_STYLES, formatDateTime, formatDay } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

const EMPTY_FORM = { name: '', institution_name: '', account_identifier: '', currency: '', account_id: '' };
const EMPTY_CRED = { name: '', country_code: 'ES', application_id: '', client_certificate: '', sync_start_date: '' };
const EXPIRY_WARN_DAYS = 14;

/**
 * Bank evidence sources and Enable Banking connections:
 * - Connect Enable Banking (credentials -> pick bank -> OAuth SCA -> pick bank account -> associate with existing Relay account)
 * - Configure initial download date, sync manually, reauthorize expired consents, or disconnect while preserving history
 * - Create and browse manual CSV/JSON bank evidence sources
 *
 * Enable Banking acts exclusively as a bank evidence provider: it never creates
 * Relay accounts or alters ledger movements, balances or valuations.
 */
@Component({
  selector: 'relay-settings-bank-evidence',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [FormsModule, RouterLink, Icon, ConfirmDialog, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      .eb-card { border-top: 1px solid var(--border-primary); }
      .eb-card:first-child { border-top: 0; }
      .eb-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 14px; padding: 12px 16px; }
      .eb-detail { display: flex; flex-direction: column; gap: 12px; margin: 0 16px 14px 60px; padding: 14px; border-radius: 12px;
        background-color: var(--color-surface-inset); }
      .eb-account { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 8px 0;
        border-top: 1px solid var(--border-primary); }
      .eb-account:first-of-type { border-top: 0; }
      .eb-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto; gap: 8px; align-items: end; }
      .eb-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
      .eb-identifier { font-family: var(--font-mono); overflow-wrap: anywhere; }
      .eb-rename { width: min(440px, calc(100vw - 32px)); padding: 0; border: 0; border-radius: 16px;
        color: var(--text-primary); background: var(--color-container); box-shadow: var(--shadow-xl); }
      .eb-rename::backdrop { background: var(--bg-overlay); }
      .eb-rename form { display: grid; gap: 14px; padding: 20px; }
      .eb-rename h2 { font-size: 16px; font-weight: var(--font-weight-medium); }
      .eb-rename .eb-actions { justify-content: flex-end; }
      .aspsp-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 8px; max-height: 260px; overflow: auto;
        padding: 4px 2px; }
      .aspsp-btn { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-radius: 10px;
        border: 1px solid var(--border-primary); background-color: var(--color-container); color: inherit; font: inherit;
        text-align: left; cursor: pointer; }
      .aspsp-btn:hover { background-color: var(--color-container-hover); }
      .aspsp-btn--selected { border-color: var(--color-blue-500); box-shadow: inset 0 0 0 1px var(--color-blue-500); }
      .aspsp-btn strong { font-size: 13.5px; font-weight: var(--font-weight-medium); }
      .aspsp-btn small { font-size: 11px; color: var(--text-subdued); }
      .mini-label { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: var(--font-weight-semibold);
        letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-subdued); }
      .eb-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      textarea.form-field__input { font-family: var(--font-mono); font-size: 12px; min-height: 96px; resize: vertical; }
      @media (max-width: 720px) {
        .eb-row, .eb-account { grid-template-columns: auto minmax(0, 1fr); }
        .eb-row > .set-control, .eb-account > .eb-actions { grid-column: 2; justify-content: flex-start; }
        .eb-grid { grid-template-columns: minmax(0, 1fr); }
        .eb-detail { margin-left: 16px; }
      }
    `,
  ],
  template: `
    <relay-settings-head icon="landmark" tone="blue" title="Evidencia bancaria"
      subtitle="Movimientos originales del banco, conservados como histórico de referencia para consultar y conciliar. No crean cuentas ni alteran tus saldos." />
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="card:2 label card:3" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    <relay-callout kind="info">Relay conserva siempre la autoridad contable: la evidencia bancaria —manual o mediante Enable Banking— nunca crea
      cuentas financieras nuevas ni modifica movimientos, saldos o valoraciones. La conciliación sigue siendo una revisión independiente.</relay-callout>

    @if (preselectedAccount(); as targetAccount) {
      <relay-callout kind="info" icon="link-2">
        Estás configurando la evidencia bancaria para <strong>{{ targetAccount.name }}</strong>. Asocia su cuenta bancaria desde Enable Banking o crea una fuente manual.
      </relay-callout>
    }

    @if (canManageConnections()) {
      <p class="group-label">Enable Banking (evidencia bancaria automática)</p>
      <section class="card">
        <relay-card-head icon="landmark" tone="blue" title="Conexiones con bancos" [count]="connections().length"
          subtitle="Conecta un banco por Open Banking (PSD2) para alimentar la evidencia bancaria de tus cuentas existentes." [divided]="true">
          <button type="button" class="button button--primary button--small" [disabled]="feedback.busy()" (click)="startConnectFlow()">
            <relay-icon name="plus" />Conectar banco
          </button>
        </relay-card-head>

        @if (!bankSyncEnabled()) {
          <div style="padding: 12px 16px">
            <relay-callout kind="warning">
              El acceso externo a <strong>Sincronización bancaria</strong> está desactivado en el servidor. Puedes consultar el histórico adquirido,
              o activarlo en <a class="link" routerLink="/settings" [queryParams]="{ section: 'system' }">Conexiones y sistema</a> para autorizar y descargar movimientos nuevos.
            </relay-callout>
          </div>
        }

        @if (showCredentialsForm()) {
          <div class="eb-detail" style="margin: 14px 16px">
            <span class="mini-label"><relay-icon name="key-round" />Paso 1 · Credenciales de Enable Banking</span>
            <p class="muted small">Introduce tu Application ID y certificado privado PEM de Enable Banking. Las credenciales se cifran y no se vuelven a mostrar.</p>
            <form class="fields" (ngSubmit)="saveCredentials()">
              <label class="form-field"><span class="form-field__label">Nombre de la conexión</span>
                <input class="form-field__input" name="cred_name" placeholder="Enable Banking" [(ngModel)]="credForm.name" /></label>
              <label class="form-field"><span class="form-field__label">País (ISO 2 letras)</span>
                <input class="form-field__input" name="cred_country" maxlength="2" required placeholder="ES" [(ngModel)]="credForm.country_code" /></label>
              <label class="form-field"><span class="form-field__label">Application ID</span>
                <input class="form-field__input" name="cred_app_id" required [(ngModel)]="credForm.application_id" /></label>
              <label class="form-field"><span class="form-field__label">Fecha inicial de descarga (opcional)</span>
                <input class="form-field__input" type="date" name="cred_start" [(ngModel)]="credForm.sync_start_date" /></label>
              <label class="form-field wide"><span class="form-field__label">Certificado privado (PEM)</span>
                <textarea class="form-field__input" name="cred_cert" required placeholder="-----BEGIN PRIVATE KEY-----&#10;...&#10;-----END PRIVATE KEY-----"
                  [(ngModel)]="credForm.client_certificate"></textarea></label>
              <div class="actions wide">
                <button type="button" class="button button--secondary" (click)="showCredentialsForm.set(false)">Cancelar</button>
                <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !credForm.application_id.trim() || !credForm.client_certificate.trim()">
                  Guardar y elegir banco
                </button>
              </div>
            </form>
          </div>
        }

        @if (pickingBankFor(); as item) {
          <div class="eb-detail" style="margin: 14px 16px">
            <span class="mini-label"><relay-icon name="landmark" />Elegir banco para autorizar</span>
            <div class="fields">
              <label class="form-field"><span class="form-field__label">Buscar banco</span>
                <input class="form-field__input" name="aspsp_search" placeholder="Santander, BBVA, ING…" [(ngModel)]="aspspSearch" /></label>
              <label class="form-field"><span class="form-field__label">País</span>
                <div style="display: flex; gap: 6px">
                  <input class="form-field__input" name="aspsp_country" maxlength="2" [(ngModel)]="aspspCountry" />
                  <button type="button" class="button button--secondary button--small" [disabled]="loadingAspsps()" (click)="loadAspsps(item, aspspCountry)">Cargar</button>
                </div>
              </label>
              <label class="form-field"><span class="form-field__label">Tipo de titular</span>
                <select class="form-field__input" name="psu_type" [(ngModel)]="selectedPsuType">
                  <option value="personal">Personal</option>
                  <option value="business">Empresa</option>
                </select>
              </label>
              <label class="form-field"><span class="form-field__label">Fecha inicial de descarga</span>
                <input class="form-field__input" type="date" name="auth_start" [(ngModel)]="authStartDate" /></label>
            </div>
            @if (loadingAspsps()) {
              <p class="muted small">Cargando bancos disponibles…</p>
            } @else {
              <div class="aspsp-list">
                @for (bank of filteredAspsps(); track bank.name) {
                  <button type="button" class="aspsp-btn" [class.aspsp-btn--selected]="selectedAspsp() === bank.name" (click)="selectedAspsp.set(bank.name)">
                    <span><strong>{{ bank.name }}</strong>@if (bank.beta) { <small> · Beta</small> }</span>
                    <small>{{ bank.country }}</small>
                  </button>
                } @empty {
                  <p class="muted small">No se han encontrado bancos para este país.</p>
                }
              </div>
            }
            <div class="actions">
              <button type="button" class="button button--secondary" (click)="pickingBankFor.set(null)">Cancelar</button>
              <button type="button" class="button button--primary" [disabled]="feedback.busy() || !selectedAspsp() || !bankSyncEnabled()" (click)="authorizeSelectedBank(item)">
                <relay-icon name="external-link" />Autorizar en el banco
              </button>
            </div>
          </div>
        }

        <div class="set-list">
          @for (conn of connections(); track conn.id) {
            <div class="eb-card">
              <div class="eb-row">
                <span class="set-icon" [class]="connectionTone(conn)"><relay-icon name="landmark" /></span>
                <span class="set-text">
                  <strong>{{ conn.name || conn.aspsp_name || 'Conexión Enable Banking' }}</strong>
                  <small>
                    {{ conn.aspsp_name || 'Sin banco seleccionado' }}{{ conn.country_code ? ' · ' + conn.country_code : '' }}
                    · {{ conn.linked_account_count }} {{ conn.linked_account_count === 1 ? 'sincronizada' : 'sincronizadas' }} aquí
                    @if (conn.shared_account_count) { · {{ conn.shared_account_count }} en otra conexión }
                    @if (pendingAccounts(conn); as pending) { · {{ pending }} por asociar }
                    @if (conn.last_synced_at) { · última sincronización {{ dateTime(conn.last_synced_at) }} }
                    @if (conn.session_expires_at) { · caduca {{ day(conn.session_expires_at) }} }
                  </small>
                </span>
                <span class="set-control">
                  <span class="tag-soft" [class]="connectionBadge(conn).tone">
                    <relay-icon [name]="connectionBadge(conn).icon" />{{ connectionBadge(conn).label }}
                  </span>
                  @if (!conn.aspsp_name) {
                    <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || !bankSyncEnabled()" (click)="openBankPicker(conn, false)">
                      Elegir banco
                    </button>
                  } @else if (renewalRequired(conn)) {
                    <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || !bankSyncEnabled()" (click)="reauthorize(conn)">
                      <relay-icon name="refresh-cw" />Reautorizar
                    </button>
                  } @else if (conn.linked_account_count || conn.needs_authorization) {
                    <button type="button" class="button button--outline button--small" [disabled]="feedback.busy() || conn.syncing || !bankSyncEnabled()" (click)="syncConnection(conn)">
                      <relay-icon name="refresh-cw" />{{ conn.needs_authorization ? 'Comprobar acceso' : conn.latest_sync?.failed ? 'Reintentar' : 'Sincronizar' }}
                    </button>
                  }
                  <button type="button" class="icon-button" [attr.aria-expanded]="expanded() === conn.id"
                    [attr.aria-label]="'Opciones de ' + (conn.name || 'la conexión')" (click)="toggleConnection(conn)">
                    <relay-icon name="chevron-down" class="expand" [attr.data-open]="expanded() === conn.id" />
                  </button>
                </span>
              </div>

              @if (expanded() === conn.id) {
                <div class="eb-detail">
                  @if (conn.latest_sync?.failed && conn.latest_sync?.error) {
                    <relay-callout kind="danger">Error en la última sincronización: {{ conn.latest_sync?.error }}</relay-callout>
                  }
                  @if (conn.session_valid && isExpiringSoon(conn.session_expires_at)) {
                    <relay-callout kind="warning">El consentimiento caduca el {{ day(conn.session_expires_at) }}. Puedes reautorizarlo antes para no interrumpir las descargas.</relay-callout>
                  }

                  <form class="eb-grid" (ngSubmit)="saveConnection(conn)">
                    <label class="form-field"><span class="form-field__label">Nombre de la conexión</span>
                      <input class="form-field__input" name="conn_name" [(ngModel)]="connName" /></label>
                    <label class="form-field"><span class="form-field__label">Fecha inicial de descarga</span>
                      <input class="form-field__input" type="date" name="conn_start" [(ngModel)]="connStart" /></label>
                    <button type="submit" class="button button--secondary" [disabled]="feedback.busy()">Guardar</button>
                  </form>

                  <span class="mini-label"><relay-icon name="wallet" />Cuentas autorizadas</span>
                  @for (ba of bankAccounts(); track ba.id) {
                    @let shared = ba.shared_source;
                    @let source = sourceFor(ba.source_id || shared?.id);
                    <div class="eb-account">
                      <span class="set-icon" [class.tone-green]="ba.linked" [class.tone-blue]="shared" [class.tone-gray]="!ba.linked && !shared">
                        <relay-icon [name]="shared ? 'users' : ba.linked ? 'link-2' : 'landmark'" />
                      </span>
                      <div class="set-text">
                        <span class="eb-title">
                          <strong>{{ accountTitle(ba, source) }}</strong>
                          @if (shared) {
                            <span class="tag-soft tone-blue">Compartida</span>
                          }
                        </span>
                        <small>
                          @if (ba.iban) { <span class="eb-identifier">{{ ba.iban }}</span> · }
                          {{ ba.currency }}@if (ba.name) { · {{ ba.name }} }
                        </small>
                        @if (shared) {
                          <small>{{ shared.archived ? 'Evidencia archivada en' : 'Evidencia desde' }} <strong>{{ shared.connection_name }}</strong></small>
                        }
                      </div>
                      @if (shared || (ba.linked && ba.source_id)) {
                        <span class="eb-actions">
                          <a class="button button--outline button--small" [routerLink]="['/bank-evidence', shared?.id || ba.source_id]">Abrir evidencia</a>
                          @if (source && source.capabilities.manage) {
                            <button type="button" class="icon-button" [attr.aria-label]="'Cambiar nombre de ' + accountTitle(ba, source)"
                              title="Cambiar nombre" (click)="startRename(source)"><relay-icon name="pencil-line" /></button>
                          }
                          @if (ba.linked) {
                            <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="unlinkBankAccount(conn, ba)">Desvincular</button>
                          }
                        </span>
                      } @else {
                        <span class="eb-actions">
                          <select class="select inline-select" [attr.aria-label]="'Cuenta de Relay para ' + accountTitle(ba, source)"
                            [(ngModel)]="linkTargets[ba.id]" [name]="'eb-target-' + ba.id">
                            <option value="">Elige cuenta de Relay…</option>
                            @for (account of writableAccounts(); track account.id) {
                              <option [value]="account.id">{{ account.name }}</option>
                            }
                          </select>
                          <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || !linkTargets[ba.id]"
                            (click)="linkBankAccount(conn, ba)">Asociar evidencia</button>
                        </span>
                      }
                    </div>
                  } @empty {
                    <p class="empty">{{ bankAccountsLoaded() ? 'Autoriza el banco para listar sus cuentas.' : 'Cargando cuentas…' }}</p>
                  }

                  <div class="eb-actions" style="justify-content: space-between; border-top: 1px solid var(--border-primary); padding-top: 10px">
                    <div class="eb-actions">
                      @if (conn.aspsp_name) {
                        <button type="button" class="button button--outline button--small" [disabled]="feedback.busy() || !bankSyncEnabled()" (click)="reauthorize(conn)">
                          <relay-icon name="refresh-cw" />Reautorizar acceso
                        </button>
                      }
                      <button type="button" class="button button--outline button--small" [disabled]="feedback.busy() || !bankSyncEnabled()" (click)="openBankPicker(conn, true)">
                        <relay-icon name="plus" />Conectar otro banco
                      </button>
                    </div>
                    <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()" (click)="disconnecting.set(conn)">
                      <relay-icon name="circle-x" />Desconectar
                    </button>
                  </div>
                </div>
              }
            </div>
          } @empty {
            <div style="padding: 14px 16px" class="muted small">
              Todavía no hay conexiones con Enable Banking. Pulsa <strong>Conectar banco</strong> para añadir credenciales y autorizar tu banco como fuente de evidencia.
            </div>
          }
        </div>
      </section>
    }

    @for (group of groups(); track group.key) {
      <p class="group-label">{{ group.label }}</p>
      <section class="card">
        <div class="set-list">
          @for (source of group.items; track source.id) {
            <div class="set-row" [class.tone-blue]="source.account_id" [class.tone-gray]="!source.account_id">
              <span class="set-icon"><relay-icon [name]="source.archived ? 'archive' : source.account_id ? 'link-2' : 'landmark'" /></span>
              <span class="set-text">
                <strong>{{ evidenceTitle(source) }}</strong>
                <small>
                  @if (source.account_name && source.account_name !== evidenceTitle(source)) { {{ source.account_name }} · }
                  @if (source.institution_name) { {{ source.institution_name }} · }
                  {{ summary(source) }}
                </small>
              </span>
              <span class="set-control">
                @if (source.bank_connection; as bc) {
                  <span class="tag-soft" [class]="renewalRequired(bc) ? 'tone-red' : bc.needs_authorization ? 'tone-orange' : 'tone-green'">
                    {{ renewalRequired(bc) ? 'Reautorizar' : bc.needs_authorization ? 'Acceso pendiente' : 'Enable Banking' }}
                  </span>
                }
                <a class="button button--outline button--small" [routerLink]="['/bank-evidence', source.id]">Abrir</a>
                @if (source.capabilities.manage) {
                  <button type="button" class="icon-button" [attr.aria-label]="'Cambiar nombre de ' + evidenceTitle(source)"
                    title="Cambiar nombre" (click)="startRename(source)"><relay-icon name="pencil-line" /></button>
                }
              </span>
            </div>
          } @empty {
            <p class="empty" style="padding: 14px 16px">{{ group.empty }}</p>
          }
        </div>
      </section>
    }

    <p class="group-label">Alta manual (CSV / JSON)</p>
    <section class="card">
      <relay-card-head icon="plus" tone="gray" title="Nueva fuente manual" subtitle="Crea una fuente para importar extractos CSV o JSON sin conexión bancaria."
        [divided]="true" collapsible [(open)]="manualFormOpen" />
      @if (manualFormOpen()) {
        <form class="fields" style="padding: 14px 16px" (ngSubmit)="create()">
          <label class="form-field"><span class="form-field__label">Nombre</span>
            <input class="form-field__input" name="name" maxlength="120" required [(ngModel)]="form.name" /></label>
          <label class="form-field"><span class="form-field__label">Cuenta de Relay</span>
            <select class="form-field__input" name="account" [(ngModel)]="form.account_id" (ngModelChange)="accountPicked($event)">
              <option value="">Sin vincular</option>
              @for (account of linkable(); track account.id) {
                <option [value]="account.id">{{ account.name }}</option>
              }
            </select>
          </label>
          <label class="form-field"><span class="form-field__label">Entidad</span>
            <input class="form-field__input" name="institution" maxlength="120" [(ngModel)]="form.institution_name" /></label>
          <label class="form-field"><span class="form-field__label">Identificador (IBAN o últimos dígitos)</span>
            <input class="form-field__input" name="identifier" maxlength="64" [(ngModel)]="form.account_identifier" /></label>
          <label class="form-field"><span class="form-field__label">Moneda</span>
            <input class="form-field__input" name="currency" maxlength="3" placeholder="La de la cuenta" [(ngModel)]="form.currency" /></label>
          <div class="actions wide">
            <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !form.name.trim()"><relay-icon name="plus" />Crear fuente</button>
          </div>
        </form>
      }
    </section>

    <dialog #renameDialog class="eb-rename" aria-labelledby="evidence-rename-title" (close)="renaming.set(null)">
      <form (ngSubmit)="saveSourceName()">
        <h2 id="evidence-rename-title">Cambiar nombre de la evidencia</h2>
        <label class="form-field"><span class="form-field__label">Nombre visible</span>
          <input class="form-field__input" name="source_name" maxlength="120" autocomplete="off" required autofocus [(ngModel)]="sourceName" />
        </label>
        @if (feedback.error(); as message) {
          <relay-callout kind="danger">{{ message }}</relay-callout>
        }
        <div class="eb-actions">
          <button type="button" class="button button--secondary" (click)="renameDialog.close()">Cancelar</button>
          <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !sourceName.trim()">Guardar</button>
        </div>
      </form>
    </dialog>

    @if (disconnecting(); as conn) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Desconectar Enable Banking?" action="Desconectar"
        [busy]="feedback.busy()" [phrase]="conn.name || conn.aspsp_name || 'DESCONECTAR'"
        body="Relay dejará de descargar movimientos de este banco. Todo el histórico de evidencia bancaria adquirido y tus cuentas de Relay se conservan intactos."
        (confirmed)="disconnectConnection(conn)" (cancelled)="disconnecting.set(null)" />
    }
  `,
})
export class BankEvidenceSection {
  private readonly evidence = inject(BankEvidenceApi);
  private readonly admin = inject(SettingsAdminApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly feedback = new Feedback();
  protected readonly day = formatDay;
  protected readonly dateTime = formatDateTime;
  protected readonly evidenceTitle = evidenceSourceTitle;
  private readonly renameDialog = viewChild.required<ElementRef<HTMLDialogElement>>('renameDialog');
  protected readonly renaming = signal<EvidenceSource | null>(null);
  protected sourceName = '';

  protected readonly sources = signal<EvidenceSource[]>([]);
  protected readonly accounts = signal<ManagedAccount[]>([]);
  protected readonly connections = signal<BankConnection[]>([]);
  protected readonly canManageConnections = signal(false);
  protected readonly bankSyncEnabled = signal(true);

  protected readonly expanded = signal<string | null>(null);
  protected readonly bankAccounts = signal<BankAccount[]>([]);
  protected readonly bankAccountsLoaded = signal(false);
  protected readonly showCredentialsForm = signal(false);
  protected readonly pickingBankFor = signal<BankConnection | null>(null);
  protected readonly pickingNewConnection = signal(false);
  protected readonly aspsps = signal<EnableBankingAspsp[]>([]);
  protected readonly loadingAspsps = signal(false);
  protected readonly selectedAspsp = signal<string | null>(null);
  protected readonly disconnecting = signal<BankConnection | null>(null);
  protected readonly manualFormOpen = signal(false);
  protected readonly wantedAccountId = signal<string | null>(null);

  protected form = { ...EMPTY_FORM };
  protected credForm = { ...EMPTY_CRED };
  protected connName = '';
  protected connStart = '';
  protected aspspSearch = '';
  protected aspspCountry = 'ES';
  protected selectedPsuType = 'personal';
  protected authStartDate = '';
  protected linkTargets: Record<string, string> = {};

  protected readonly preselectedAccount = computed(() => {
    const id = this.wantedAccountId();
    return id ? (this.accounts().find((account) => account.id === id) ?? null) : null;
  });

  protected readonly writableAccounts = computed(() => this.accounts().filter((account) => account.capabilities.write));
  private readonly sourcesById = computed(() => new Map(this.sources().map((source) => [source.id, source])));

  /** Writable accounts without a source yet: an account has at most one. */
  protected readonly linkable = computed(() => {
    const taken = new Set(this.sources().map((source) => source.account_id));
    return this.accounts().filter((account) => account.capabilities.write && !taken.has(account.id));
  });

  protected readonly filteredAspsps = computed(() => {
    const query = this.aspspSearch.trim().toLowerCase();
    const list = this.aspsps();
    return query ? list.filter((item) => item.name.toLowerCase().includes(query)) : list;
  });

  protected readonly groups = computed(() => {
    const all = this.sources();
    return [
      { key: 'linked', label: 'Fuentes vinculadas a una cuenta', empty: 'Ninguna fuente está vinculada a una cuenta.', items: all.filter((item) => item.account_id && !item.archived) },
      { key: 'unlinked', label: 'Sin vincular', empty: 'No hay fuentes sin vincular.', items: all.filter((item) => !item.account_id && !item.archived) },
      { key: 'archived', label: 'Archivadas', empty: '', items: all.filter((item) => item.archived) },
    ].filter((group) => group.key === 'linked' || group.items.length);
  });

  constructor() {
    void this.feedback.load(async () => {
      const [sources, accounts] = await Promise.all([this.evidence.sources({ include_archived: true }), this.admin.accounts()]);
      this.sources.set(sources);
      this.accounts.set(accounts);

      // Family admins with full visibility can manage Enable Banking connections
      try {
        const connections = await this.admin.bankConnections();
        this.connections.set(connections);
        this.canManageConnections.set(true);
        if (connections.length > 0 && connections[0].external_access_enabled !== undefined) {
          this.bankSyncEnabled.set(Boolean(connections[0].external_access_enabled));
        }
      } catch {
        this.canManageConnections.set(false);
      }

      const params = this.route.snapshot.queryParamMap;
      const wanted = params.get('account_id');
      const bankItem = params.get('bank_item');
      const bankError = params.get('bank_error');
      const bankAuthorized = params.get('bank_authorized');

      if (bankError) this.feedback.error.set(bankError);
      if (bankAuthorized) this.feedback.notice.set('Banco autorizado. Selecciona la cuenta bancaria para asociarla como evidencia de tu cuenta de Relay.');

      if (wanted) {
        this.wantedAccountId.set(wanted);
        const existing = sources.find((source) => source.account_id === wanted);
        if (existing && !bankItem) {
          await this.router.navigate(['/bank-evidence', existing.id], { replaceUrl: true });
          return;
        }
        if (this.linkable().some((account) => account.id === wanted)) {
          this.form.account_id = wanted;
          this.accountPicked(wanted);
        }
      }

      if (bankItem) {
        const targetConn = this.connections().find((item) => item.id === bankItem);
        if (targetConn) await this.toggleConnection(targetConn);
      }
    });
  }

  protected readonly renewalRequired = bankEvidenceRenewalRequired;

  protected connectionTone(conn: BankConnection): string {
    if (this.renewalRequired(conn)) return 'tone-red';
    if (conn.syncing || conn.needs_authorization) return 'tone-orange';
    if (conn.latest_sync?.failed) return 'tone-red';
    return 'tone-blue';
  }

  protected connectionBadge(conn: BankConnection): { label: string; icon: string; tone: string } {
    if (!conn.aspsp_name) return { label: 'Sin banco', icon: 'hourglass', tone: 'tone-orange' };
    if (conn.syncing) return { label: 'Sincronizando', icon: 'refresh-cw', tone: 'tone-orange' };
    if (this.renewalRequired(conn)) return { label: 'Reautorizar', icon: 'circle-alert', tone: 'tone-red' };
    if (conn.needs_authorization) return { label: 'Acceso pendiente', icon: 'circle-alert', tone: 'tone-orange' };
    if (conn.latest_sync?.failed) return { label: 'Error', icon: 'circle-alert', tone: 'tone-red' };
    if (conn.pending_account_setup) return { label: 'Asociar cuenta', icon: 'hourglass', tone: 'tone-orange' };
    if (this.isExpiringSoon(conn.session_expires_at)) return { label: 'Caduca pronto', icon: 'clock', tone: 'tone-orange' };
    return { label: 'Conectado', icon: 'circle-check', tone: 'tone-green' };
  }

  protected isExpiringSoon(expiresAt: string | null): boolean {
    if (!expiresAt) return false;
    const ms = new Date(expiresAt).getTime() - Date.now();
    return ms > 0 && ms <= EXPIRY_WARN_DAYS * 86_400_000;
  }

  protected startConnectFlow(): void {
    const existing = this.connections().find((conn) => conn.credentials_configured);
    if (existing) {
      void this.openBankPicker(existing, Boolean(existing.aspsp_name));
    } else {
      this.showCredentialsForm.set(true);
      this.pickingBankFor.set(null);
    }
  }

  protected async saveCredentials(): Promise<void> {
    let created: BankConnection | null = null;
    const ok = await this.feedback.run('Credenciales guardadas', async () => {
      created = await this.admin.createBankConnection({
        name: this.credForm.name.trim() || 'Enable Banking',
        country_code: this.credForm.country_code.trim().toUpperCase(),
        application_id: this.credForm.application_id.trim(),
        client_certificate: this.credForm.client_certificate.trim(),
        ...(this.credForm.sync_start_date ? { sync_start_date: this.credForm.sync_start_date } : {}),
      });
      this.connections.set(await this.admin.bankConnections());
      this.credForm = { ...EMPTY_CRED };
      this.showCredentialsForm.set(false);
    });
    if (ok && created && this.bankSyncEnabled()) {
      await this.openBankPicker(created, false);
    }
  }

  protected async openBankPicker(conn: BankConnection, newConnection: boolean): Promise<void> {
    this.showCredentialsForm.set(false);
    this.pickingBankFor.set(conn);
    this.pickingNewConnection.set(newConnection);
    this.selectedAspsp.set(null);
    this.aspspSearch = '';
    this.aspspCountry = conn.country_code || 'ES';
    this.authStartDate = conn.sync_start_date || '';
    if (this.bankSyncEnabled()) await this.loadAspsps(conn, this.aspspCountry);
  }

  protected async loadAspsps(conn: BankConnection, country: string): Promise<void> {
    this.loadingAspsps.set(true);
    try {
      const response = await this.admin.bankAspsps(conn.id, country.trim().toUpperCase());
      this.aspsps.set(response.aspsps);
    } catch (err) {
      this.feedback.error.set(errorMessage(err));
      this.aspsps.set([]);
    } finally {
      this.loadingAspsps.set(false);
    }
  }

  protected async authorizeSelectedBank(conn: BankConnection): Promise<void> {
    const aspsp = this.selectedAspsp();
    if (!aspsp) return;
    await this.feedback.run(null, async () => {
      const result = await this.admin.authorizeBank(conn.id, {
        aspsp_name: aspsp,
        psu_type: this.selectedPsuType,
        country_code: this.aspspCountry.trim().toUpperCase(),
        new_connection: this.pickingNewConnection(),
        ...(this.authStartDate ? { sync_start_date: this.authStartDate } : {}),
        ...(this.wantedAccountId() ? { return_account_id: this.wantedAccountId()! } : {}),
      });
      window.location.assign(result.authorization_url);
    });
  }

  protected async reauthorize(conn: BankConnection): Promise<void> {
    await this.feedback.run(null, async () => {
      const result = await this.admin.reauthorizeBank(conn.id, {
        ...(this.wantedAccountId() ? { return_account_id: this.wantedAccountId()! } : {}),
      });
      window.location.assign(result.authorization_url);
    });
  }

  protected async toggleConnection(conn: BankConnection): Promise<void> {
    if (this.expanded() === conn.id) {
      this.expanded.set(null);
      return;
    }
    this.expanded.set(conn.id);
    this.connName = conn.name ?? '';
    this.connStart = conn.sync_start_date ?? '';
    await this.loadBankAccounts(conn);
  }

  protected async saveConnection(conn: BankConnection): Promise<void> {
    await this.feedback.run('Conexión actualizada', async () => {
      await this.admin.updateBankConnection(conn.id, {
        ...(this.connName.trim() ? { name: this.connName.trim() } : {}),
        sync_start_date: this.connStart || null,
      });
      this.connections.set(await this.admin.bankConnections());
    });
  }

  protected async syncConnection(conn: BankConnection): Promise<void> {
    await this.feedback.run('Sincronización de evidencia en marcha', async () => {
      await this.admin.syncBank(conn.id);
      this.connections.set(await this.admin.bankConnections());
    });
  }

  protected async linkBankAccount(conn: BankConnection, ba: BankAccount): Promise<void> {
    const accountId = this.linkTargets[ba.id];
    if (!accountId) return;
    let sourceId: string | null = null;
    const ok = await this.feedback.run('Cuenta asociada como evidencia bancaria', async () => {
      const source = await this.admin.linkBankAccount(conn.id, ba.id, accountId);
      sourceId = source.id;
      if (conn.session_valid && this.bankSyncEnabled()) {
        try {
          await this.admin.syncBank(conn.id);
        } catch {
          // Best-effort initial sync; user can also trigger manually on the evidence page
        }
      }
      this.sources.set(await this.evidence.sources({ include_archived: true }));
      this.connections.set(await this.admin.bankConnections());
      await this.loadBankAccounts(conn);
    });
    if (ok && sourceId) {
      await this.router.navigate(['/bank-evidence', sourceId]);
    }
  }

  protected async unlinkBankAccount(conn: BankConnection, ba: BankAccount): Promise<void> {
    await this.feedback.run('Cuenta bancaria desvinculada. El histórico adquirido se conserva.', async () => {
      await this.admin.unlinkBankAccount(conn.id, ba.id);
      await this.loadBankAccounts(conn);
      this.sources.set(await this.evidence.sources({ include_archived: true }));
      this.connections.set(await this.admin.bankConnections());
    });
  }

  protected pendingAccounts(conn: BankConnection): number {
    return Math.max(0, (conn.total_accounts_count ?? conn.linked_account_count) - conn.linked_account_count - (conn.shared_account_count ?? 0));
  }

  protected sourceFor(id?: string | null): EvidenceSource | undefined {
    return id ? this.sourcesById().get(id) : undefined;
  }

  protected accountTitle(account: BankAccount, source?: EvidenceSource): string {
    return source ? evidenceSourceTitle(source) : bankAccountTitle(account);
  }

  protected startRename(source: EvidenceSource): void {
    this.feedback.error.set(null);
    this.sourceName = evidenceSourceTitle(source);
    this.renaming.set(source);
    this.renameDialog().nativeElement.showModal();
  }

  protected async saveSourceName(): Promise<void> {
    const source = this.renaming();
    const name = this.sourceName.trim();
    if (!source || !name) return;
    const saved = await this.feedback.run('Nombre de evidencia guardado', async () => {
      const updated = await this.evidence.update(source.id, { name });
      this.sources.update((sources) => sources.map((item) => item.id === source.id ? updated : item));
    });
    if (saved && this.renaming() === source) this.renameDialog().nativeElement.close();
  }

  protected async disconnectConnection(conn: BankConnection): Promise<void> {
    const ok = await this.feedback.run('Enable Banking desconectado. Todo el histórico de evidencia se conserva.', async () => {
      await this.admin.disconnectBank(conn.id);
      this.connections.set(await this.admin.bankConnections());
      this.sources.set(await this.evidence.sources({ include_archived: true }));
    });
    this.disconnecting.set(null);
    if (ok) this.expanded.set(null);
  }

  protected accountPicked(id: string): void {
    const account = this.accounts().find((item) => item.id === id);
    if (!account) return;
    if (!this.form.name.trim()) this.form.name = account.name;
    if (!this.form.institution_name.trim() && account.institution_name) this.form.institution_name = account.institution_name;
  }

  protected summary(source: EvidenceSource): string {
    if (!source.records_count) return 'sin movimientos';
    const count = `${source.records_count.toLocaleString('es-ES')} ${source.records_count === 1 ? 'movimiento' : 'movimientos'}`;
    return `${count} · ${formatDay(source.first_booked_on)} – ${formatDay(source.last_booked_on)}`;
  }

  protected async create(): Promise<void> {
    const values = Object.fromEntries(Object.entries(this.form).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
    if (values['currency']) values['currency'] = values['currency'].toUpperCase();
    let created: EvidenceSource | null = null;
    const ok = await this.feedback.run(null, async () => {
      created = await this.evidence.create(values as { name: string });
    });
    if (ok && created) await this.router.navigate(['/bank-evidence', (created as EvidenceSource).id]);
  }

  private async loadBankAccounts(conn: BankConnection): Promise<void> {
    this.bankAccountsLoaded.set(false);
    this.bankAccounts.set([]);
    try {
      const items = await this.admin.bankAccounts(conn.id);
      this.bankAccounts.set(items);
      const wanted = this.wantedAccountId();
      if (wanted) {
        for (const ba of items) {
          if (!ba.linked && !ba.shared_source && !this.linkTargets[ba.id]) this.linkTargets[ba.id] = wanted;
        }
      }
    } catch (err) {
      this.feedback.error.set(errorMessage(err));
    } finally {
      this.bankAccountsLoaded.set(true);
    }
  }
}
