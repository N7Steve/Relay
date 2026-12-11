import { Component, type ElementRef, type OnInit, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AgendaApi, type Schedule } from '../../core/agenda';
import { errorMessage } from '../../core/api';
import { normalizeAmount, shortDate } from '../../core/format';
import { FREQUENCY_LABELS, type PaymentType, isTransferBased } from '../../core/planning';
import { Icon } from '../../shared/icon';

/** Shared look of Agenda's modal dialogs. */
export const AGENDA_DIALOG_STYLES = `
  dialog { width: min(560px, calc(100% - 32px)); padding: 0; border: 0; border-radius: var(--radius-xl); color: var(--text-primary); background-color: var(--color-container); box-shadow: var(--shadow-xl); }
  dialog::backdrop { background-color: var(--bg-overlay); }
  .dlg-panel { display: flex; flex-direction: column; gap: 14px; padding: 20px; max-height: calc(100dvh - 48px); overflow-y: auto; }
  .dlg-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .dlg-head h3 { margin: 0; font-size: 18px; font-weight: var(--font-weight-semibold); }
  .dlg-actions { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; }
`;

/** One occurrence to confirm, already described for display. */
export interface ConfirmTarget {
  paymentId: string;
  scheduledDate: string;
  title: string;
  type: PaymentType;
  amount: string;
  amountText: string;
  currency: string;
  account: string;
  target: string;
  estimated: boolean;
  loanManaged: boolean;
}

/**
 * Confirms an occurrence with the real date and amount (classic confirm_entry_form).
 * A loan's instalment is the contract's figure: shown, never typed or sent.
 */
@Component({
  selector: 'relay-agenda-confirm-dialog',
  imports: [FormsModule, Icon],
  template: `
    <dialog #dialog (close)="closed.emit()">
      <form class="dlg-panel" (ngSubmit)="confirm()">
        <header class="dlg-head">
          <h3>Confirmar «{{ item().title }}»</h3>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="dialog.close()"><relay-icon name="x" /></button>
        </header>
        <p class="muted small">
          @if (item().type === 'household_contribution') {
            Se registrará la aportación al hogar desde {{ item().account }}
          } @else {
            Se creará {{ isTransferBased(item().type) ? 'la transferencia desde' : 'la transacción en' }} {{ item().account }}
          }
          @if (isTransferBased(item().type) && item().target) {
            hacia {{ item().target }}
          }
          · programado el {{ short(item().scheduledDate) }}.
        </p>
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }
        @if (item().loanManaged) {
          <div class="fixed">
            <span class="label">Importe</span>
            <strong class="privacy-sensitive">{{ item().amountText }}</strong>
            <small class="muted">Es la cuota del préstamo para ese mes según su contrato; no se puede cambiar aquí.</small>
          </div>
          <label class="form-field">
            <span class="form-field__label">Fecha del cargo</span>
            <input class="form-field__input" type="date" name="confirm_date" [(ngModel)]="date" />
          </label>
        } @else {
          <div class="form-grid">
            <label class="form-field">
              <span class="form-field__label">Importe</span>
              <span class="form-field__money">
                <input class="form-field__input" name="confirm_amount" inputmode="decimal" [(ngModel)]="amount" />
                <span class="muted">{{ item().currency }}</span>
              </span>
            </label>
            <label class="form-field">
              <span class="form-field__label">Fecha del cargo</span>
              <input class="form-field__input" type="date" name="confirm_date" [(ngModel)]="date" />
            </label>
          </div>
          @if (item().estimated) {
            <p class="alert alert--info small"><relay-icon name="info" />Es una estimación. Sustitúyela por el importe real antes de confirmar.</p>
          }
        }
        <footer class="dlg-actions">
          <button type="button" class="button button--secondary" (click)="dialog.close()">Cancelar</button>
          <button type="submit" class="button button--primary" [disabled]="busy()">Confirmar</button>
        </footer>
      </form>
    </dialog>
  `,
  styles:
    AGENDA_DIALOG_STYLES +
    `
    .fixed { display: flex; flex-direction: column; gap: 4px; padding: 12px; border-radius: 10px; background-color: var(--color-surface-inset); }
    .fixed strong { font-size: 18px; font-weight: var(--font-weight-semibold); }
  `,
})
export class AgendaConfirmDialog implements OnInit {
  private readonly api = inject(AgendaApi);
  readonly item = input.required<ConfirmTarget>();
  readonly today = input.required<string>();
  readonly confirmed = output<void>();
  readonly closed = output<void>();
  protected readonly isTransferBased = isTransferBased;
  protected amount = '';
  protected date = '';
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  ngOnInit(): void {
    const item = this.item();
    this.amount = String(Math.abs(Number(item.amount)));
    // Like classic: a past occurrence keeps its date, a future one defaults to today.
    this.date = item.scheduledDate < this.today() ? item.scheduledDate : this.today();
  }

  protected short(date: string): string {
    return shortDate(date);
  }

  protected async confirm(): Promise<void> {
    const item = this.item();
    let amount: string | undefined;
    if (!item.loanManaged) {
      try {
        amount = normalizeAmount(this.amount);
      } catch (err) {
        this.error.set(errorMessage(err));
        return;
      }
      if (Number(amount) === Math.abs(Number(item.amount))) amount = undefined;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.confirm(item.paymentId, item.scheduledDate, this.date || undefined, amount);
      this.confirmed.emit();
      this.dialog().nativeElement.close();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}

/** A loan-owned series, read only (classic scheduled_payments/loan_series). */
@Component({
  selector: 'relay-agenda-loan-dialog',
  imports: [RouterLink, Icon],
  template: `
    <dialog #dialog (close)="closed.emit()">
      <div class="dlg-panel">
        <header class="dlg-head">
          <h3>{{ schedule().title }}</h3>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="dialog.close()"><relay-icon name="x" /></button>
        </header>
        <div class="alert alert--info note">
          <relay-icon name="landmark" />
          <span><strong>Gestionada por el préstamo.</strong> Es la orden de pago que emite el contrato cada mes: su importe, fechas,
            cuentas y estado los fija el préstamo. Desde Agenda sólo puedes confirmar u omitir cada cuota.</span>
        </div>
        <dl class="facts">
          <div><dt>Préstamo</dt><dd>{{ loanName() || '—' }}</dd></div>
          <div><dt>Cuenta de pago</dt><dd>{{ accountName() || '—' }}</dd></div>
          <div><dt>Frecuencia</dt><dd>{{ frequency(schedule().frequency) }}</dd></div>
          @if (schedule().next_run_date && schedule().status !== 'completed') {
            <div><dt>Próxima cuota</dt><dd>{{ short(schedule().next_run_date!) }}</dd></div>
            <div><dt>Importe</dt><dd class="privacy-sensitive"><strong>{{ amountText() }}</strong></dd></div>
          }
        </dl>
        <footer class="dlg-actions">
          <button type="button" class="button button--secondary" (click)="dialog.close()">Cerrar</button>
          @if (loanId(); as id) {
            <a class="button button--primary" [routerLink]="['/loans', id]" (click)="dialog.close()"><relay-icon name="landmark" />Abrir préstamo</a>
          }
        </footer>
      </div>
    </dialog>
  `,
  styles:
    AGENDA_DIALOG_STYLES +
    `
    .note { align-items: flex-start; }
    .note .icon { margin-top: 2px; flex-shrink: 0; }
    .facts { display: flex; flex-direction: column; margin: 0; }
    .facts div { display: flex; justify-content: space-between; gap: 16px; padding: 8px 0; border-top: 1px solid var(--divider); font-size: 14px; }
    .facts div:first-child { border-top: 0; }
    .facts dt { color: var(--text-secondary); }
    .facts dd { margin: 0; text-align: right; }
  `,
})
export class AgendaLoanDialog {
  readonly schedule = input.required<Schedule>();
  readonly loanName = input('');
  readonly accountName = input('');
  readonly amountText = input('');
  readonly closed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected loanId(): string | null {
    return this.schedule().loan_account_id ?? this.schedule().target_account_id;
  }

  protected frequency(value: string): string {
    return FREQUENCY_LABELS[value] ?? value;
  }

  protected short(date: string): string {
    return shortDate(date);
  }
}
