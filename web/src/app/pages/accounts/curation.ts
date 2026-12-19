import { NgTemplateOutlet } from '@angular/common';
import { Component, type OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  BALANCE_SOURCES,
  CHANGE_FIELD_LABELS,
  type Consolidation,
  type ConsolidationList,
  type CurationChanges,
  Curation,
  type ReviewPoint,
  balanceSourceLabel,
  changeValue,
  consolidationHeadline,
  longDate,
} from '../../core/curation';
import type { Account } from '../../core/finance';
import { formatMoney, isoDate, minorUnits, normalizeAmount, toDecimal } from '../../core/format';
import { toCents } from '../../core/planning';
import { Icon } from '../../shared/icon';
import { CatalogDialog } from '../settings/catalog-dialog';
import { ConfirmDialog } from '../settings/confirm-dialog';
import { Feedback, SECTION_STYLES, formatDateTime } from '../settings/shared';
import { Callout } from '../settings/ui';

/**
 * Consolidation and review of one account, from its page menu. A
 * consolidation is the user's declaration that balance and curation are right
 * up to a date; Relay only accepts it when its own balance on that day
 * matches. Review points let an assistant see what was corrected after a sync.
 * Neither blocks editing old movements: changes are reported instead.
 */
@Component({
  selector: 'relay-account-curation',
  imports: [FormsModule, NgTemplateOutlet, RouterLink, Icon, Callout, CatalogDialog, ConfirmDialog],
  styles: [
    SECTION_STYLES,
    `
      .head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
      .head h3 { margin: 0; font-size: 14px; font-weight: var(--font-weight-semibold); }
      .headline { display: flex; align-items: center; gap: 6px; font-size: 13.5px; }
      .headline[data-tone='ok'] { color: var(--color-success, var(--color-green-600)); }
      .headline[data-tone='warning'] { color: var(--color-warning); }
      .rows { display: flex; flex-direction: column; }
      .row { display: flex; flex-direction: column; gap: 6px; padding: 10px 0; border-top: 1px solid var(--border-primary); }
      .row:first-child { border-top: 0; }
      .row-line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .row-line strong { font-size: 14px; font-weight: var(--font-weight-medium); }
      .value { margin-left: auto; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
      .small { font-size: 12.5px; color: var(--text-secondary); }
      .changes { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 8px 10px; border-radius: 8px; background-color: var(--color-surface-inset);
        font-size: 12.5px; list-style: none; }
      .changes b { font-weight: var(--font-weight-medium); }
      .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .grid .wide { grid-column: 1 / -1; }
      .hint { margin: 0; font-size: 12.5px; color: var(--text-secondary); }
      .link-button { border: 0; padding: 0; background: none; cursor: pointer; color: var(--text-secondary); font-size: 12.5px; text-decoration: underline; }
      .left { margin-right: auto; }
      @media (max-width: 640px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    `,
  ],
  template: `
    <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Consolidación y revisión" icon="shield-check" tone="var(--color-green-600)"
      [wide]="true" (closed)="dismissed.emit()">
      @if (feedback.error(); as message) {
        <relay-callout kind="danger">{{ message }}</relay-callout>
      }
      @if (feedback.notice(); as message) {
        <relay-callout kind="success" toast>{{ message }}</relay-callout>
      }

      <section class="txd-card">
        <div class="head">
          <h3>Consolidación</h3>
          @if (account().capabilities.write && !form()) {
            <button type="button" class="button button--secondary button--small" (click)="startConsolidation()"><relay-icon name="shield-check" />Consolidar</button>
          }
        </div>
        <p class="headline" [attr.data-tone]="headline().tone">
          <relay-icon [name]="headline().tone === 'warning' ? 'triangle-alert' : headline().tone === 'ok' ? 'badge-check' : 'circle-dashed'" />{{ headline().label }}
        </p>
        <p class="hint">Consolidar declara que el saldo y la interpretación de todos los movimientos hasta esa fecha (incluida) están verificados.
          Que el saldo cuadre no basta: tú confirmas también nombres, categorías y agrupaciones. Los movimientos de retenciones pendientes cuentan como dinero ya comprometido.</p>
        @if (list()?.recalculating) {
          <p class="hint"><relay-icon name="loader-circle" class="spin" /> La cuenta se está recalculando: las diferencias de saldo pueden estar actualizándose.</p>
        }

        @if (form(); as draft) {
          <div class="grid">
            <label class="form-field">
              <span class="form-field__label">Consolidada hasta (incluido)</span>
              <input class="form-field__input" type="date" name="as_of" required [max]="today" [(ngModel)]="draft.as_of" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Saldo disponible verificado ({{ account().currency }})</span>
              <input class="form-field__input" name="balance" inputmode="decimal" required [(ngModel)]="draft.balance" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Origen del saldo</span>
              <select class="form-field__input" name="source" [(ngModel)]="draft.balance_source">
                @for (option of sources; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            </label>
            <label class="form-field">
              <span class="form-field__label">Notas (opcional)</span>
              <input class="form-field__input" name="notes" maxlength="2000" [(ngModel)]="draft.notes" />
            </label>
          </div>
          <p class="hint">Relay recalcula su propio saldo de ese día y solo acepta la consolidación si coincide al céntimo.</p>
          <div class="row-line">
            <button type="button" class="button button--secondary button--small left" (click)="form.set(null)">Cancelar</button>
            <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || !draft.as_of || !draft.balance.trim()"
              (click)="consolidate(draft)"><relay-icon name="check" />Declarar consolidada</button>
          </div>
        }

        @if (list(); as current) {
          <div class="rows">
            @for (point of current.data; track point.id) {
              <div class="row">
                <div class="row-line">
                  <strong>{{ date(point.as_of) }}</strong>
                  <span class="tag-soft" [class.tone-green]="point.status === 'intact'" [class.tone-orange]="point.status !== 'intact'">{{ statusLabel(point) }}</span>
                  <span class="value privacy-sensitive">{{ money(point.balance, point.currency) }}</span>
                  @if (point.capabilities.delete) {
                    <button type="button" class="icon-button" title="Eliminar consolidación" aria-label="Eliminar consolidación" (click)="deleting.set(point)">
                      <relay-icon name="trash-2" />
                    </button>
                  }
                </div>
                <span class="small">{{ sourceLabel(point.balance_source) }} · {{ point.entries_count }} movimientos{{ point.window_start ? ' desde el ' + date(point.window_start) : '' }} ·
                  {{ dateTime(point.created_at) }}{{ point.created_by_name ? ' · ' + point.created_by_name : '' }}{{ point.notes ? ' · ' + point.notes : '' }}</span>
                @if (point.balance_difference && point.balance_difference !== '0.0') {
                  <span class="small privacy-sensitive">El saldo de Relay en esa fecha es ahora {{ money(point.current_balance!, point.currency) }}
                    ({{ signed(point.balance_difference, point.currency) }}).</span>
                }
                @if (point.affected_by) {
                  <span class="small">Afectada por cambios en el período de la consolidación del {{ date(point.affected_by.as_of) }}.</span>
                }
                @if (total(point.changes)) {
                  <ng-container [ngTemplateOutlet]="changeList" [ngTemplateOutletContext]="{ $implicit: point.changes }" />
                }
              </div>
            } @empty {
              <p class="hint">Aún no hay consolidaciones.</p>
            }
          </div>
        } @else {
          <p class="skeleton skeleton-row">&nbsp;</p>
        }
      </section>

      <section class="txd-card">
        <div class="head">
          <h3>Puntos de revisión</h3>
          @if (account().capabilities.annotate) {
            <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="createReviewPoint()">
              <relay-icon name="list-checks" />Marcar revisión
            </button>
          }
        </div>
        <p class="hint">Guardan cómo estaban los movimientos tras una sincronización o una auditoría. Así un asistente puede ver qué corregiste después
          y proponer <a routerLink="/knowledge" [queryParams]="{ account_id: account().id }">conocimiento</a> reutilizable.</p>
        @if (reviews(); as points) {
          <div class="rows">
            @for (point of points; track point.id) {
              <div class="row">
                <div class="row-line">
                  <strong>{{ dateTime(point.created_at) }}</strong>
                  <span class="small">{{ point.channel === 'system' ? 'Automático tras aplicar una propuesta' : (point.created_by_name ?? '') }}{{ point.channel === 'mcp' ? ' · asistente' : '' }}</span>
                  <span class="value small">{{ reviewSummary(point) }}</span>
                </div>
                <span class="small">Movimientos del {{ date(point.window_start) }} al {{ date(point.window_end) }}{{ point.notes ? ' · ' + point.notes : '' }}</span>
                @if (reviewStatus(point); as status) {
                  <span class="small"><relay-icon [name]="status.icon" />{{ status.label }}</span>
                }
                @if (reviewTotal(point)) {
                  @if (expanded() === point.id) {
                    @if (expandedChanges(); as changes) {
                      <ng-container [ngTemplateOutlet]="changeList" [ngTemplateOutletContext]="{ $implicit: changes }" />
                    } @else {
                      <p class="skeleton skeleton-row">&nbsp;</p>
                    }
                  } @else {
                    <button type="button" class="link-button" (click)="expand(point)">Ver correcciones</button>
                  }
                }
              </div>
            } @empty {
              <p class="hint">Sin puntos de revisión. Relay añade uno cada vez que se aplica una propuesta que cambia los movimientos de la cuenta.</p>
            }
          </div>
        }
      </section>

      <ng-template #changeList let-changes>
        <ul class="changes privacy-sensitive">
          @for (row of changes.modified; track row.entry_id) {
            <li><b>{{ row.name || 'Movimiento' }}</b> ({{ date(row.date) }}):
              @for (change of row.changes; track change.field; let last = $last) {
                {{ field(change.field) }} {{ value(change.field, change.before) }} → {{ value(change.field, change.after) }}{{ last ? '' : '; ' }}
              }
            </li>
          }
          @for (row of changes.deleted; track row.entry_id) {
            <li><b>Eliminado:</b> {{ row.name || 'Movimiento' }} ({{ date(row.date) }}, {{ money(row.amount, row.currency) }})</li>
          }
          @for (row of changes.added; track row.entry_id) {
            <li><b>Añadido:</b> {{ row.name || 'Movimiento' }} ({{ date(row.date) }}, {{ money(row.amount, row.currency) }})</li>
          }
          @if (changes.truncated) {
            <li class="small">Hay más cambios de los que se muestran.</li>
          }
        </ul>
      </ng-template>
    </relay-catalog-dialog>

    @if (deleting(); as point) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar esta consolidación?" action="Eliminar" [busy]="feedback.busy()"
        [body]="'Se borra la declaración del ' + date(point.as_of) + '. Los movimientos y saldos no cambian.'"
        (confirmed)="removeConsolidation(point)" (cancelled)="deleting.set(null)" />
    }
  `,
})
export class AccountCuration implements OnInit {
  private readonly curation = inject(Curation);
  readonly account = input.required<Account>();
  /** Consolidation state changed: the page refreshes its headline. */
  readonly changed = output<void>();
  readonly dismissed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly list = signal<ConsolidationList | null>(null);
  protected readonly reviews = signal<ReviewPoint[] | null>(null);
  protected readonly form = signal<{ as_of: string; balance: string; balance_source: string; notes: string } | null>(null);
  protected readonly deleting = signal<Consolidation | null>(null);
  protected readonly expanded = signal<string | null>(null);
  protected readonly expandedChanges = signal<CurationChanges | null>(null);
  protected readonly headline = computed(() => consolidationHeadline(this.list()));
  protected readonly sources = BALANCE_SOURCES;
  protected readonly today = isoDate(new Date());
  protected readonly date = longDate;
  protected readonly dateTime = formatDateTime;
  protected readonly sourceLabel = balanceSourceLabel;
  protected readonly field = (name: string) => CHANGE_FIELD_LABELS[name] ?? name;
  protected readonly value = changeValue;

  ngOnInit(): void {
    void this.feedback.load(() => this.reload());
  }

  protected money(amount: string, currency: string): string {
    return formatMoney(toCents(amount, minorUnits(currency)), currency);
  }

  protected signed(amount: string, currency: string): string {
    return formatMoney(toCents(amount, minorUnits(currency)), currency, { sign: true });
  }

  protected statusLabel(point: Consolidation): string {
    if (point.status === 'intact') return 'Intacta';
    return point.status === 'affected' ? 'Afectada' : 'Afectada por una anterior';
  }

  protected total(changes: CurationChanges): number {
    return changes.modified_count + changes.deleted_count + changes.added_count;
  }

  protected reviewTotal(point: ReviewPoint): number {
    const changes = point.changes;
    return changes ? changes.modified_count + changes.deleted_count + changes.added_count : 0;
  }

  /** Whether the corrections of a superseded point were already analyzed by an assistant. */
  protected reviewStatus(point: ReviewPoint): { icon: string; label: string } | null {
    if (!this.reviewTotal(point)) return null;
    if (point.corrections_status === 'pending_review') return { icon: 'triangle-alert', label: 'Correcciones pendientes de analizar' };
    if (point.corrections_status === 'reviewed') return { icon: 'badge-check', label: 'Correcciones analizadas' };
    return null;
  }

  protected reviewSummary(point: ReviewPoint): string {
    const changes = point.changes;
    if (!changes || !this.reviewTotal(point)) return 'Sin correcciones';
    const parts = [
      changes.modified_count ? `${changes.modified_count} modificados` : '',
      changes.deleted_count ? `${changes.deleted_count} eliminados` : '',
      changes.added_count ? `${changes.added_count} añadidos` : '',
    ].filter(Boolean);
    return parts.join(' · ');
  }

  protected startConsolidation(): void {
    const account = this.account();
    const balance = (account.balance_cents < 0 ? '-' : '') + toDecimal(account.balance_cents, account.currency);
    this.form.set({ as_of: this.today, balance, balance_source: 'manual', notes: '' });
  }

  protected async consolidate(draft: { as_of: string; balance: string; balance_source: string; notes: string }): Promise<void> {
    const ok = await this.feedback.run('Cuenta consolidada', async () => {
      const negative = draft.balance.trim().startsWith('-');
      const balance = (negative ? '-' : '') + normalizeAmount(draft.balance);
      await this.curation.createConsolidation({ account_id: this.account().id, as_of: draft.as_of, balance, balance_source: draft.balance_source, notes: draft.notes });
      await this.reload();
    });
    if (ok) {
      this.form.set(null);
      this.changed.emit();
    }
  }

  protected async removeConsolidation(point: Consolidation): Promise<void> {
    const ok = await this.feedback.run('Consolidación eliminada', async () => {
      await this.curation.deleteConsolidation(point.id);
      await this.reload();
    });
    if (ok) {
      this.deleting.set(null);
      this.changed.emit();
    }
  }

  protected async createReviewPoint(): Promise<void> {
    await this.feedback.run('Punto de revisión creado', async () => {
      await this.curation.createReviewPoint(this.account().id);
      this.reviews.set(await this.curation.reviewPoints(this.account().id));
    });
  }

  protected async expand(point: ReviewPoint): Promise<void> {
    this.expanded.set(point.id);
    this.expandedChanges.set(null);
    await this.feedback.run(null, async () => {
      const result = await this.curation.curationChanges(this.account().id, point.id);
      if (this.expanded() === point.id) this.expandedChanges.set(result.changes);
    });
  }

  private async reload(): Promise<void> {
    const id = this.account().id;
    const [list, reviews] = await Promise.all([this.curation.consolidations(id), this.curation.reviewPoints(id)]);
    this.list.set(list);
    this.reviews.set(reviews);
  }
}
