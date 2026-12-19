import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { formatMoney, minorUnits } from '../../../core/format';
import { toCents } from '../../../core/planning';
import { type PendingChange, type PendingChangeVerification, SettingsApi } from '../../../core/settings';
import { Icon } from '../../../shared/icon';
import { ConfirmDialog } from '../confirm-dialog';
import { Feedback, SECTION_STYLES, formatDateTime } from '../shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from '../ui';
import {
  actionLabel,
  changeTypeLabel,
  detailContext,
  fieldLabel,
  fieldValue,
  groupAmount,
  groupContext,
  operationLabel,
  stateLabel,
  statesLabel,
  statusInfo,
} from './labels';

/**
 * One MCP proposal, as classic settings/pending_changes#show: a summary per
 * kind of change, then every item with its current and proposed values, and
 * the decision (approve, discard) while it is still open.
 */
@Component({
  selector: 'relay-pending-change-detail',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [Icon, SettingsHead, CardHead, Callout, SettingsSkeleton, ConfirmDialog],
  styles: [
    SECTION_STYLES,
    `
      .back { align-self: flex-start; margin-bottom: -8px; border: 0; padding: 0; background: none; cursor: pointer; }
      .summary-card { gap: 0; }
      .grid-wrap { margin: 0 -16px -16px; overflow-x: auto; }
      table { width: 100%; border-collapse: collapse; font-size: 13px; }
      th, td { padding: 10px 16px; border-top: 1px solid var(--border-primary); text-align: left; vertical-align: top; }
      thead th { border-top: 0; padding-top: 12px; font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em;
        text-transform: uppercase; color: var(--text-subdued); white-space: nowrap; }
      td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      td strong { display: block; font-weight: var(--font-weight-medium); }
      td small { display: block; color: var(--text-secondary); font-size: 12px; line-height: 1.45; }
      .cmp { display: flex; flex-direction: column; gap: 3px; min-width: 180px; }
      .cmp span { color: var(--text-secondary); }
      .cmp--before b { font-weight: var(--font-weight-regular, 400); }
      .cmp--after b { font-weight: var(--font-weight-medium); color: var(--text-primary); }
      .err { color: var(--color-destructive); }
      .review-bar { position: sticky; bottom: 12px; z-index: 5; display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border-radius: 14px;
        background-color: var(--color-container); box-shadow: var(--shadow-lg), inset 0 0 0 1px color-mix(in oklab, var(--color-orange-500) 40%, transparent); }
      .review-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
      .privacy { overflow-wrap: anywhere; }
    `,
  ],
  template: `
    <button type="button" class="back back-link" (click)="back.emit()"><relay-icon name="arrow-left" />Todas las propuestas</button>
    <relay-settings-head icon="list-checks" tone="orange" [title]="change()?.credential_name || 'Propuesta de un asistente'"
      [subtitle]="change() ? 'Propuesta del ' + dateTime(change()!.created_at) : 'Cargando la propuesta…'">
      @if (change()) {
        <span [class]="'tag-soft ' + status().tone"><relay-icon [name]="status().icon" />{{ status().label }}</span>
      }
    </relay-settings-head>
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="stats:3 card:3 card:4" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    @if (change(); as current) {
      <dl class="kv">
        <div><dt>Estado</dt><dd>{{ status().label }}</dd></div>
        <div><dt>Operaciones</dt><dd>{{ current.applied_count }} de {{ current.operations_count }} aplicadas</dd></div>
        <div><dt>Qué cambia</dt><dd>{{ kinds() }}</dd></div>
      </dl>

      <section class="card summary-card">
        <relay-card-head icon="layers" tone="orange" title="Resumen de la propuesta" [divided]="true"
          subtitle="Importes de nuevas operaciones, por cuenta y moneda. Las transferencias cuentan la salida una vez, sin comisiones. No es un total neto de saldo." />
        <div class="grid-wrap">
          <table>
            <thead><tr><th>Cambios</th><th>Cuentas o elementos</th><th class="num">Importe propuesto</th><th>Aplicación</th></tr></thead>
            <tbody>
              @for (group of current.groups; track $index) {
                <tr>
                  <td><strong>{{ typeLabel(group.type, group.count) }}</strong><small>{{ action(group.action) }}</small></td>
                  <td class="privacy-sensitive privacy">{{ context(group) }}</td>
                  <td class="num privacy-sensitive">{{ amount(group) }}</td>
                  <td>{{ states(group.states) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>

      @if (current.verification; as check) {
        <section class="card summary-card">
          <relay-card-head icon="scale" [tone]="verificationTone(check)" title="Verificación de saldos" [divided]="true"
            [subtitle]="verificationSubtitle(check)" />
          @if (check.ledger_changed && current.status === 'pending') {
            <relay-callout kind="warning">Los movimientos de alguna cuenta verificada han cambiado después de la verificación. Si apruebas, Relay no aplicará nada:
              pide al asistente que vuelva a verificar la propuesta.</relay-callout>
          } @else if (!check.current) {
            <relay-callout kind="warning">Se añadieron operaciones después de la verificación: sus cifras no las incluyen.</relay-callout>
          }
          @for (failure of check.failed_operations; track $index) {
            <relay-callout kind="warning">No se pudo ensayar {{ failure.name }}: {{ failure.error || failure.reason }}</relay-callout>
          }
          @for (warning of check.warnings; track $index) {
            <relay-callout kind="info">{{ warning.account_name }}: modifica movimientos consolidados hasta el {{ warning.as_of }}.</relay-callout>
          }
          <div class="grid-wrap">
            <table>
              <thead><tr><th>Cuenta</th><th class="num">Saldo inicial</th><th class="num">Cambio neto</th><th class="num">Saldo final</th><th class="num">Objetivo</th><th class="num">Diferencia</th></tr></thead>
              <tbody>
                @for (row of check.accounts; track row.account_id) {
                  <tr>
                    <td class="privacy-sensitive"><strong>{{ row.name }}</strong><small>{{ row.date }}{{ row.strategy_note ? ' · historial inverso' : '' }}</small>
                      @if (row.error) {
                        <small class="err">{{ row.error }}</small>
                      }
                    </td>
                    <td class="num privacy-sensitive">{{ money(row.balance_before, row.currency) }}</td>
                    <td class="num privacy-sensitive">{{ money(row.net_change, row.currency, true) }}</td>
                    <td class="num privacy-sensitive">{{ money(row.balance_after, row.currency) }}</td>
                    <td class="num privacy-sensitive">{{ money(row.target_balance, row.currency) }}</td>
                    <td class="num privacy-sensitive" [class.err]="row.balanced === false">
                      {{ row.balanced === null ? '—' : row.balanced ? 'Cuadra' : money(row.difference, row.currency, true) }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      } @else if (current.status === 'pending') {
        <relay-callout kind="info">El asistente no ha verificado los saldos de esta propuesta. Puedes pedirle que use verify_proposal antes de aprobar.</relay-callout>
      }

      <relay-callout kind="info">Los valores actuales se leen al abrir esta página: no son un historial ni garantizan el resultado. Solo se muestran los campos propuestos; los importes conservan su signo y moneda.</relay-callout>

      @for (group of current.groups; track $index) {
        <section class="card summary-card">
          <relay-card-head [icon]="group.action === 'delete' ? 'trash-2' : group.action === 'create' ? 'plus' : 'pencil-line'"
            [tone]="group.action === 'delete' ? 'red' : group.action === 'create' ? 'green' : 'blue'"
            [title]="action(group.action) + ' · ' + typeLabel(group.type, group.count)" [divided]="true" collapsible #fold />
          @if (fold.open()) {
            <div class="grid-wrap">
              <table>
                <thead><tr><th>Elemento</th><th>Valor actual</th><th>Valor propuesto</th><th>Aplicación</th></tr></thead>
                <tbody>
                  @for (detail of group.details; track $index) {
                    <tr>
                      <td class="privacy-sensitive privacy">
                        <strong>{{ detail.name || 'Operación propuesta' }}</strong>
                        @if (operation(detail); as label) {
                          <small>{{ label }}</small>
                        }
                        @if (detailContext(detail); as line) {
                          <small>{{ line }}</small>
                        }
                        @if (!detail.changes.length) {
                          <small>Esta operación no tiene comparativa por campos: revisa su alcance en el resumen antes de aprobar.</small>
                        }
                      </td>
                      <td class="privacy-sensitive">
                        <span class="cmp cmp--before">
                          @for (row of detail.changes; track $index) {
                            <span>{{ field(row.field) }}: <b>{{ value(row.field, row.before) }}</b></span>
                          }
                        </span>
                      </td>
                      <td class="privacy-sensitive">
                        <span class="cmp cmp--after">
                          @for (row of detail.changes; track $index) {
                            <span>{{ field(row.field) }}: <b>{{ value(row.field, row.after) }}</b></span>
                          }
                        </span>
                      </td>
                      <td>
                        {{ state(detail.state) }}
                        @if (detail.error) {
                          <small class="err">{{ detail.error }}</small>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </section>
      }

      @switch (current.status) {
        @case ('pending') {
          <div class="review-bar" role="region" aria-label="Decisión">
            <relay-callout kind="warning">Aprueba cuando el asistente haya terminado. Los cambios se aplican en orden; si uno falla, los anteriores se conservan. No hay deshacer.</relay-callout>
            @if (current.connection_unavailable) {
              <relay-callout kind="warning">La conexión que preparó esta propuesta ya no está disponible. Puedes aprobarla con tus permisos actuales o descartarla.</relay-callout>
            }
            <div class="review-actions">
              <button type="button" class="button button--secondary" [disabled]="feedback.busy()" (click)="review('reject')"><relay-icon name="x" />Descartar propuesta</button>
              <button type="button" class="button button--primary" [disabled]="feedback.busy()" (click)="confirming.set(true)"><relay-icon name="check" />Aprobar cambios</button>
            </div>
          </div>
        }
        @case ('failed') {
          <relay-callout kind="warning">
            La ejecución se ha detenido. Las operaciones completadas siguen aplicadas; la fallida y las restantes no. Pide al asistente una propuesta corregida.
            @if (current.failure_message) {
              <br /><strong>{{ current.failure_message }}</strong>
            }
          </relay-callout>
          <div class="actions">
            <button type="button" class="button button--secondary" [disabled]="feedback.busy() || !current.review_token" (click)="review('reject')">
              <relay-icon name="x" />Descartar cambios restantes
            </button>
          </div>
        }
      }
      @if (current.status === 'approved' || current.status === 'applying') {
        <relay-callout kind="info" icon="loader-circle">Se están aplicando los cambios aprobados. Actualiza para ver el progreso.</relay-callout>
        <div class="actions">
          <button type="button" class="button button--secondary" [disabled]="feedback.busy()" (click)="refresh()"><relay-icon name="refresh-cw" />Actualizar</button>
        </div>
      }
    }

    @if (confirming()) {
      <relay-settings-confirm title="¿Aplicar los cambios de esta propuesta?" action="Aprobar cambios" [busy]="feedback.busy()"
        body="Puede añadir, modificar o eliminar datos de forma definitiva."
        (confirmed)="review('approve')" (cancelled)="confirming.set(false)" />
    }
  `,
})
export class PendingChangeDetail {
  private readonly api = inject(SettingsApi);
  readonly id = input.required<string>();
  readonly back = output<void>();
  /** A decision was taken: the list (and the menu badge) should reload. */
  readonly reviewed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly change = signal<PendingChange | null>(null);
  protected readonly confirming = signal(false);
  protected readonly status = computed(() => statusInfo(this.change()?.status ?? 'pending'));
  protected readonly kinds = computed(() => {
    const change = this.change();
    if (!change) return '';
    const totals = new Map<string, number>();
    for (const group of change.groups) totals.set(group.type, (totals.get(group.type) ?? 0) + group.count);
    return [...totals].map(([type, count]) => changeTypeLabel(type, count)).join(' · ') || '—';
  });
  protected readonly dateTime = formatDateTime;
  protected readonly typeLabel = changeTypeLabel;
  protected readonly action = actionLabel;
  protected readonly context = groupContext;
  protected readonly amount = groupAmount;
  protected readonly states = statesLabel;
  protected readonly state = stateLabel;
  protected readonly field = fieldLabel;
  protected readonly value = fieldValue;
  protected readonly operation = operationLabel;
  protected readonly detailContext = detailContext;

  protected money(value: string | null, currency: string, sign = false): string {
    if (value === null || value === undefined) return '—';
    return formatMoney(toCents(value, minorUnits(currency)), currency, { sign });
  }

  protected verificationTone(check: PendingChangeVerification): 'green' | 'orange' | 'gray' {
    if (check.ledger_changed || !check.complete || check.balanced === false) return 'orange';
    return check.balanced ? 'green' : 'gray';
  }

  protected verificationSubtitle(check: PendingChangeVerification): string {
    const when = check.verified_at ? `Ensayada el ${formatDateTime(check.verified_at)} con las reglas de Relay, sin guardar nada.` : '';
    if (!check.complete) return `${when} El ensayo no pudo completarse.`;
    if (check.balanced === null) return `${when} Sin saldo objetivo: muestra el efecto de la propuesta.`;
    return `${when} ${check.balanced ? 'Todas las cuentas cuadran con su saldo objetivo.' : 'Alguna cuenta no cuadra con su saldo objetivo.'}`;
  }

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => {
        this.change.set(null);
        void this.feedback.load(async () => this.change.set(await this.api.pendingChange(id)));
      });
    });
  }

  protected async refresh(): Promise<void> {
    await this.feedback.run(null, () => this.reload());
  }

  private async reload(): Promise<void> {
    this.change.set(await this.api.pendingChange(this.id()));
  }

  protected async review(decision: 'approve' | 'reject'): Promise<void> {
    const change = this.change();
    this.confirming.set(false);
    if (!change?.review_token) return;
    const message = decision === 'approve' ? 'Propuesta aprobada: los cambios se aplicarán en segundo plano' : 'Propuesta descartada';
    const ok = await this.feedback.run(message, async () => {
      await this.api.reviewPendingChange(change.id, decision, change.review_token!);
    });
    // Approved or not, the detail shows the server's current state and a fresh review token.
    await this.reload().catch(() => undefined);
    if (ok) this.reviewed.emit();
  }
}
