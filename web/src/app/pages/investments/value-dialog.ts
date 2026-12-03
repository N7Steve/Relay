import { Component, type ElementRef, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api';
import { formatMoney, isoDate, minorUnits, normalizeAmount } from '../../core/format';
import { Icon } from '../../shared/icon';
import { AccountsApi } from '../accounts/api';

/**
 * Records a managed portfolio's total value on a date (update_managed_portfolio_value): Relay
 * books the difference as its return, leaving contributions and withdrawals apart.
 */
@Component({
  selector: 'relay-portfolio-value-dialog',
  imports: [FormsModule, Icon],
  styles: `
    dialog { width: min(440px, calc(100vw - 32px)); padding: 0; border: 0; border-radius: 16px; color: var(--text-primary);
      background-color: var(--color-container); box-shadow: var(--shadow-xl); }
    dialog::backdrop { background-color: var(--bg-overlay); }
    form { display: flex; flex-direction: column; gap: 14px; padding: 20px; }
    h2 { font-size: 16px; font-weight: var(--font-weight-medium); }
    .preview { display: flex; justify-content: space-between; gap: 12px; padding: 10px 12px; border-radius: 10px; font-size: 14px;
      background-color: var(--color-surface-inset); }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
  `,
  template: `
    <dialog #dialog (cancel)="$event.preventDefault(); closed.emit()" (click)="onBackdrop($event)">
      <form (ngSubmit)="save()">
        <div>
          <h2>Actualizar valor · {{ name() }}</h2>
          <p class="muted small">Escribe el valor total que muestra tu roboadvisor. Relay anota la diferencia como rentabilidad; las aportaciones y retiradas no cuentan.</p>
        </div>
        <div class="form-grid">
          <label class="form-field">
            <span class="form-field__label">Valor total</span>
            <span class="form-field__money">
              <input #amountInput class="form-field__input" name="amount" inputmode="decimal" required placeholder="0,00" [(ngModel)]="amount" />
              <span class="muted">{{ currency() }}</span>
            </span>
          </label>
          <label class="form-field">
            <span class="form-field__label">Fecha</span>
            <input class="form-field__input" type="date" name="date" required [max]="today" [(ngModel)]="date" />
          </label>
        </div>
        @if (change(); as preview) {
          <p class="preview"><span class="muted">Cambio frente al valor actual</span>
            <strong class="privacy-sensitive" [class.figure--positive]="preview.cents > 0" [class.figure--debt]="preview.cents < 0">{{ preview.label }}</strong></p>
        }
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }
        <div class="actions">
          <button type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
          <button type="submit" class="button button--primary" [disabled]="busy()">
            <relay-icon [name]="busy() ? 'loader-circle' : 'check'" [class.spin]="busy()" />Guardar valor
          </button>
        </div>
      </form>
    </dialog>
  `,
})
export class PortfolioValueDialog {
  private readonly accounts = inject(AccountsApi);
  readonly accountId = input.required<string>();
  readonly name = input.required<string>();
  readonly currency = input.required<string>();
  /** Current value, in cents, to preview the change. */
  readonly current = input(0);
  readonly saved = output<void>();
  readonly closed = output<void>();
  protected readonly today = isoDate(new Date());
  protected amount = '';
  protected date = this.today;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly amountInput = viewChild.required<ElementRef<HTMLInputElement>>('amountInput');

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      this.amountInput().nativeElement.focus();
    });
  }

  protected change(): { cents: number; label: string } | null {
    if (this.date !== this.today) return null;
    try {
      const cents = Math.round(Number(normalizeAmount(this.amount)) * minorUnits(this.currency())) - this.current();
      return { cents, label: formatMoney(cents, this.currency(), { sign: true }) };
    } catch {
      return null;
    }
  }

  protected async save(): Promise<void> {
    if (this.busy()) return;
    this.error.set(null);
    let amount: string;
    try {
      amount = normalizeAmount(this.amount);
    } catch (err) {
      this.error.set(errorMessage(err));
      return;
    }
    this.busy.set(true);
    try {
      await this.accounts.updateManagedValue(this.accountId(), amount, this.date);
      this.saved.emit();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement && !this.busy()) this.closed.emit();
  }
}
