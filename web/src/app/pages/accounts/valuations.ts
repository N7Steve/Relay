import { NgTemplateOutlet } from '@angular/common';
import { Component, type OnInit, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api';
import type { Account } from '../../core/finance';
import { formatMoney, isoDate, minorUnits, shortDate } from '../../core/format';
import { toCents } from '../../core/planning';
import { Icon } from '../../shared/icon';
import { CatalogDialog } from '../settings/catalog-dialog';
import { ConfirmDialog } from '../settings/confirm-dialog';
import { Feedback } from '../settings/shared';
import { Callout } from '../settings/ui';
import { AccountsApi, type AccountDetails, type ReconciliationPreview, type ValuationRow } from './api';
import { centsToInput, signedAmount } from './options';

export function money(value: string | null | undefined, currency: string): string {
  return value === null || value === undefined ? '—' : formatMoney(toCents(value, minorUnits(currency)), currency);
}

const KIND_LABELS: Record<string, string> = {
  opening_anchor: 'Saldo inicial',
  current_anchor: 'Saldo actual',
  reconciliation: 'Actualización de saldo',
};

/** What a balance update changes, in classic's wording (valuations/_confirmation_contents). */
const SUBJECT: Record<string, string> = {
  depository: 'el saldo de la cuenta',
  credit_card: 'el saldo de la tarjeta de crédito',
  loan: 'el saldo del préstamo',
  property: 'el valor del inmueble',
  vehicle: 'el valor del vehículo',
  crypto: 'el saldo de criptomonedas',
  other_asset: 'el valor del activo',
  other_liability: 'el saldo de la deuda',
};

interface Editing {
  row: ValuationRow | null;
  date: string;
  amount: string;
  notes: string;
}

/**
 * Balance updates of an account (classic valuations): list, add, edit and
 * delete, each change reviewed before it is saved. Managed portfolios record
 * their value with update_managed_portfolio_value instead. Plain accounts open
 * it as a dialog from the page menu (`asDialog`), or straight on a new balance
 * (`startWithNew`).
 */
@Component({
  selector: 'relay-account-valuations',
  imports: [FormsModule, NgTemplateOutlet, Icon, CatalogDialog, ConfirmDialog, Callout],
  styles: `
    :host { display: block; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--border-primary); }
    .head h2 { font-size: 15px; font-weight: var(--font-weight-medium); }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; width: 100%; padding: 12px 16px; border: 0;
      border-bottom: 1px solid var(--border-primary); text-align: left; font: inherit; color: inherit; background: transparent; }
    .row:last-child { border-bottom: 0; }
    button.row { cursor: pointer; }
    button.row:hover { background-color: var(--color-surface-hover, var(--color-container-inset)); }
    .main { display: flex; flex-direction: column; min-width: 0; }
    .main strong { font-size: 14px; font-weight: var(--font-weight-medium); }
    .main small { overflow: hidden; font-size: 12.5px; color: var(--text-secondary); text-overflow: ellipsis; white-space: nowrap; }
    .value { font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .grid .wide { grid-column: 1 / -1; }
    .hint { font-size: 13px; color: var(--text-secondary); }
    .summary { display: flex; flex-direction: column; gap: 6px; padding: 12px; border-radius: 10px; background-color: var(--color-container); }
    .line { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; color: var(--text-secondary); }
    .line strong { color: var(--text-primary); font-variant-numeric: tabular-nums; }
    .negative { color: var(--color-destructive); }
    .left { margin-right: auto; }
  `,
  template: `
    @if (!asDialog()) {
      <section class="card card--flush"><ng-container [ngTemplateOutlet]="list" /></section>
    } @else if (!startWithNew()) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Saldos" icon="circle-dollar-sign" tone="var(--color-blue-500)" (closed)="dismissed.emit()">
        <section class="card card--flush"><ng-container [ngTemplateOutlet]="list" /></section>
      </relay-catalog-dialog>
    }

    <ng-template #list>
      <header class="head">
        <h2>{{ details().managed_portfolio ? 'Valor de la cartera' : 'Actualizaciones de saldo' }}</h2>
        @if (canAdd()) {
          <button type="button" class="button button--secondary button--small" (click)="startNew()">
            <relay-icon name="plus" />{{ details().managed_portfolio ? 'Actualizar valor' : 'Nuevo saldo' }}
          </button>
        }
      </header>
      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }
      @if (feedback.notice(); as message) {
        <relay-callout kind="success" toast>{{ message }}</relay-callout>
      }
      @if (rows(); as list) {
        @for (row of list; track row.id) {
          @if (canEdit()) {
            <button type="button" class="row" (click)="startEdit(row)">
              <span class="main"><strong>{{ day(row.date) }}</strong><small>{{ kind(row) }}{{ row.notes ? ' · ' + row.notes : '' }}</small></span>
              <span class="value privacy-sensitive">{{ money(row.amount, row.currency) }}</span>
            </button>
          } @else {
            <div class="row">
              <span class="main"><strong>{{ day(row.date) }}</strong><small>{{ kind(row) }}{{ row.notes ? ' · ' + row.notes : '' }}</small></span>
              <span class="value privacy-sensitive">{{ money(row.amount, row.currency) }}</span>
            </div>
          }
        } @empty {
          <p class="empty-list muted">Aún no hay actualizaciones de saldo en esta cuenta.</p>
        }
      } @else {
        @for (row of [1, 2, 3]; track row) {
          <p class="skeleton skeleton-row">&nbsp;</p>
        }
      }
    </ng-template>

    @if (editing(); as current) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="current.row ? 'Editar saldo' : details().managed_portfolio ? 'Valor de la cartera' : 'Nuevo saldo'"
        icon="circle-dollar-sign" tone="var(--color-blue-500)" (closed)="close()">
        @if (feedback.error(); as message) {
          <relay-callout kind="danger">{{ message }}</relay-callout>
        }
        @if (preview(); as result) {
          <section class="txd-card">
            <h3 class="txd-card-title"><relay-icon name="circle-check" />Revisar</h3>
            @if (isInvestment()) {
              <p class="hint">Esto {{ current.row ? 'cambiará' : 'actualizará' }} el valor de la cuenta el <strong>{{ longDay(current.date) }}</strong> a:</p>
              <div class="summary">
                <div class="line"><span>Valor total de la cuenta</span><strong>{{ money(result.new_balance, account().currency) }}</strong></div>
                <div class="line"><span>Valor de las posiciones</span><span>{{ money(holdingsValue(result), account().currency) }}</span></div>
                <div class="line"><span>Efectivo del bróker</span>
                  <span [class.negative]="Number(result.new_cash_balance ?? 0) < 0">{{ money(result.new_cash_balance ?? '0', account().currency) }}</span></div>
              </div>
            } @else {
              <p class="hint">{{ current.row ? 'Cambiará' : 'Actualizará' }} {{ subject() }} el <strong>{{ longDay(current.date) }}</strong> a
                <strong>{{ money(result.new_balance, account().currency) }}</strong>.</p>
            }
            <p class="hint">Todas las transacciones y saldos futuros se recalcularán en función de {{ current.row ? 'este cambio' : 'esta actualización' }}.</p>
          </section>
        } @else {
          <section class="txd-card">
            <h3 class="txd-card-title"><relay-icon name="pencil-line" />Valor</h3>
            <div class="grid">
              <label class="form-field">
                <span class="form-field__label">Fecha</span>
                <input class="form-field__input" type="date" name="date" required [max]="today" [(ngModel)]="current.date" />
              </label>
              <label class="form-field">
                <span class="form-field__label">Valor de la cuenta en la fecha ({{ account().currency }})</span>
                <input class="form-field__input" name="amount" inputmode="decimal" required placeholder="0,00" [(ngModel)]="current.amount" />
              </label>
              @if (current.row) {
                <label class="form-field wide">
                  <span class="form-field__label">Notas</span>
                  <textarea class="form-field__input" name="notes" rows="3" [(ngModel)]="current.notes"></textarea>
                </label>
              }
            </div>
            @if (current.row?.linked) {
              <p class="hint">Este saldo llegó del banco; la próxima sincronización puede volver a cambiarlo.</p>
            }
          </section>
        }

        <ng-container ngProjectAs="[dialog-actions]">
          @if (current.row && !preview()) {
            <button type="button" class="button button--outline-danger left" (click)="deleting.set(current.row)"><relay-icon name="trash-2" />Eliminar</button>
          }
          @if (preview()) {
            <button type="button" class="button button--secondary" (click)="preview.set(null)"><relay-icon name="arrow-left" />Volver</button>
            <button type="button" class="button button--primary" [disabled]="feedback.busy()" (click)="confirm(current)">
              <relay-icon name="check" />Confirmar
            </button>
          } @else {
            <button type="button" class="button button--secondary" (click)="close()">Cancelar</button>
            <button type="button" class="button button--primary" [disabled]="feedback.busy() || !current.amount.trim() || !current.date"
              (click)="review(current)">
              <relay-icon name="arrow-right" />{{ details().managed_portfolio && !current.row ? 'Guardar' : 'Revisar' }}
            </button>
          }
        </ng-container>
      </relay-catalog-dialog>
    }

    @if (deleting(); as row) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar esta actualización de saldo?" action="Eliminar" [busy]="feedback.busy()"
        [body]="'Se borrará el saldo del ' + day(row.date) + ' y se recalcularán los saldos posteriores. No se puede deshacer.'"
        (confirmed)="remove(row)" (cancelled)="deleting.set(null)" />
    }
  `,
})
export class AccountValuations implements OnInit {
  private readonly api = inject(AccountsApi);
  readonly account = input.required<Account>();
  readonly details = input.required<AccountDetails>();
  /** A balance update was saved or removed (balances and the chart change). */
  readonly changed = output<void>();
  /** Shown as a dialog of its own rather than a tab's card. */
  readonly asDialog = input(false);
  /** Dialog mode: open straight on a new balance, and close with it. */
  readonly startWithNew = input(false);
  /** The dialog (or the new-balance form it opened on) was closed. */
  readonly dismissed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly rows = signal<ValuationRow[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly editing = signal<Editing | null>(null);
  protected readonly preview = signal<ReconciliationPreview | null>(null);
  protected readonly deleting = signal<ValuationRow | null>(null);
  protected readonly today = isoDate(new Date());
  protected readonly money = money;
  protected readonly Number = Number;
  protected readonly day = shortDate;
  protected readonly canEdit = computed(() => this.account().capabilities.write && !this.details().contract_managed);
  /** Classic offers a new balance on manual accounts only; managed portfolios record their value. */
  protected readonly canAdd = computed(() => this.canEdit() && (this.details().managed_portfolio || !this.details().linked));
  protected readonly isInvestment = computed(() => this.account().account_type === 'investment');
  protected readonly subject = computed(() => SUBJECT[this.account().account_type ?? ''] ?? 'el saldo');

  constructor() {
    effect(() => {
      const id = this.account().id;
      untracked(() => void this.load(id));
    });
  }

  ngOnInit(): void {
    if (this.asDialog() && this.startWithNew()) this.startNew();
  }

  protected kind(row: ValuationRow): string {
    return KIND_LABELS[row.details.kind ?? ''] ?? 'Actualización de saldo';
  }

  protected longDay(value: string): string {
    return new Date(`${value}T00:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  protected holdingsValue(result: ReconciliationPreview): string {
    return String(Number(result.new_balance) - Number(result.new_cash_balance ?? 0));
  }

  protected startNew(): void {
    this.feedback.error.set(null);
    this.preview.set(null);
    this.editing.set({ row: null, date: this.today, amount: '', notes: '' });
  }

  protected startEdit(row: ValuationRow): void {
    this.feedback.error.set(null);
    this.preview.set(null);
    const cents = toCents(row.amount, minorUnits(row.currency));
    this.editing.set({ row, date: row.date, amount: centsToInput(cents, row.currency), notes: row.notes ?? '' });
  }

  protected close(): void {
    this.editing.set(null);
    this.preview.set(null);
    if (this.asDialog() && this.startWithNew()) this.dismissed.emit();
  }

  protected async review(current: Editing): Promise<void> {
    await this.feedback.run(null, async () => {
      const amount = signedAmount(current.amount);
      if (this.details().managed_portfolio && !current.row) {
        await this.api.updateManagedValue(this.account().id, amount, current.date);
        this.done('Valor de la cartera actualizado');
        return;
      }
      this.preview.set(await this.api.previewReconciliation(this.account().id, amount, current.date, current.row?.entryable_id));
    });
  }

  protected async confirm(current: Editing): Promise<void> {
    await this.feedback.run(null, async () => {
      const amount = signedAmount(current.amount);
      if (current.row) await this.api.updateValuation(current.row.entryable_id, { amount, date: current.date, notes: current.notes.trim() });
      else await this.api.reconcile(this.account().id, amount, current.date);
      this.done(current.row ? 'Saldo actualizado' : 'Cuenta actualizada');
    });
  }

  protected async remove(row: ValuationRow): Promise<void> {
    await this.feedback.run(null, async () => {
      await this.api.deleteValuation(row.entryable_id);
      this.deleting.set(null);
      this.done('Actualización de saldo eliminada');
    });
    this.deleting.set(null);
  }

  private done(message: string): void {
    this.changed.emit();
    this.feedback.flash(message);
    void this.load(this.account().id);
    this.close();
  }

  private async load(id: string): Promise<void> {
    try {
      const rows = await this.api.valuations(id);
      if (id === this.account().id) this.rows.set(rows);
      this.error.set(null);
    } catch (err) {
      this.rows.set([]);
      this.error.set(errorMessage(err));
    }
  }
}
