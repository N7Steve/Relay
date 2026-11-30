import { Component, type OnInit, inject, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { shortDate } from '../../core/format';
import { type LoanDetail, Loans, amountInput, loanMoney } from '../../core/loans';
import { Icon } from '../../shared/icon';
import { CatalogDialog } from '../settings/catalog-dialog';
import { Feedback } from '../settings/shared';
import { LOAN_FORM_STYLES } from './loan-rate-forms';

/**
 * An extra repayment recorded from the loan (classic loans/prepayments/new).
 * With a paying account Relay creates the transfer, fee on the paying side;
 * a contract-managed loan requires it, since its account takes no other money.
 */
@Component({
  selector: 'relay-loan-prepayment-dialog',
  imports: [FormsModule, Icon, CatalogDialog],
  styles: LOAN_FORM_STYLES,
  template: `
    @let data = loan();
    <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Registrar amortización anticipada" icon="piggy-bank" (closed)="closed.emit()">
      <form id="loan-prepayment-form" class="txd-card" (ngSubmit)="save()">
        <p class="lf-intro">Registra lo que has adelantado al banco y lo que elegiste: menos plazo o menos cuota. El cuadro se recalcula desde esa fecha.</p>
        <div class="lf-grid">
          <label class="form-field">
            <span class="form-field__label">Fecha</span>
            <input class="form-field__input" type="date" name="paid_on" required [(ngModel)]="paidOn" />
          </label>
          <label class="form-field">
            <span class="form-field__label">Importe</span>
            <input class="form-field__input" name="amount" inputmode="decimal" required placeholder="10.000,00" [(ngModel)]="amount" />
          </label>
          <label class="form-field">
            <span class="form-field__label">Modalidad</span>
            <select class="form-field__input" name="mode" [(ngModel)]="mode">
              <option value="reduce_term">Reducir plazo</option>
              <option value="reduce_payment">Reducir cuota</option>
            </select>
          </label>
          <label class="form-field">
            <span class="form-field__label">Comisión</span>
            <input class="form-field__input" name="fee" inputmode="decimal" placeholder="0,00" [(ngModel)]="fee" />
          </label>
        </div>
        <p class="lf-hint">Reducir plazo mantiene la cuota y adelanta el final; reducir cuota mantiene el final y baja la cuota.</p>
        <label class="form-field">
          <span class="form-field__label">Se paga desde</span>
          <select class="form-field__input" name="source" [required]="data.terms.contract_managed" [(ngModel)]="source">
            @if (!data.terms.contract_managed) {
              <option value="">Ninguna: el movimiento ya está (o llegará) en la cuenta del préstamo</option>
            }
            @for (account of accounts(); track account.id) {
              <option [value]="account.id">{{ account.name }}</option>
            }
          </select>
        </label>
        <p class="lf-hint">
          {{ data.terms.contract_managed
            ? 'Relay crea la transferencia desde esta cuenta. La cuenta del préstamo no admite movimientos que no registre el propio préstamo.'
            : 'Con una cuenta, Relay crea la transferencia (y la comisión en esa cuenta). Sin ella, se enlaza el movimiento que llegue al préstamo.' }}
        </p>
        @if (data.terms.contract_managed && !accounts().length) {
          <p class="alert alert--error"><relay-icon name="triangle-alert" />No tienes cuentas en {{ data.summary.currency }} desde las que pagar.</p>
        }
        <label class="form-field">
          <span class="form-field__label">Notas (opcional)</span>
          <textarea class="form-field__input" name="notes" rows="2" [(ngModel)]="notes"></textarea>
        </label>
        @if (feedback.error(); as message) {
          <p class="alert alert--error" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
        }
      </form>
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
      <button dialog-actions type="submit" form="loan-prepayment-form" class="button button--primary" [disabled]="feedback.busy()">Registrar</button>
    </relay-catalog-dialog>
  `,
})
export class LoanPrepaymentDialog implements OnInit {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  readonly saved = output<void>();
  readonly closed = output<void>();
  protected readonly feedback = new Feedback();
  protected paidOn = '';
  protected amount = '';
  protected mode: 'reduce_term' | 'reduce_payment' = 'reduce_term';
  protected fee = '';
  protected source = '';
  protected notes = '';

  protected accounts(): { id: string; name: string }[] {
    return this.loan().write_options?.source_accounts ?? [];
  }

  ngOnInit(): void {
    const loan = this.loan();
    this.paidOn = loan.write_options?.next_payment_date ?? loan.as_of;
    if (loan.terms.contract_managed) this.source = this.accounts()[0]?.id ?? '';
  }

  protected async save(): Promise<void> {
    const ok = await this.feedback.run(null, async () => {
      await this.loans.addPrepayment(this.loan().account.id, {
        paid_on: this.paidOn,
        amount: amountInput(this.amount),
        mode: this.mode,
        fee: amountInput(this.fee) || '0',
        notes: this.notes.trim(),
        ...(this.source ? { source_account_id: this.source } : {}),
      });
    });
    if (ok) this.saved.emit();
  }
}

/** Hands the Agenda series that pays the instalment to the loan, or creates it. Classic loans/instalment_series/new. */
@Component({
  selector: 'relay-loan-series-dialog',
  imports: [FormsModule, Icon, CatalogDialog],
  styles: `
    ${LOAN_FORM_STYLES}
    .ls-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px;
      border-radius: 8px; background-color: var(--color-container-inset); }
    .ls-row p { margin: 0; }
    .ls-title { font-size: 14px; font-weight: var(--font-weight-medium); }
  `,
  template: `
    @let options = loan().write_options;
    <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Cuota en Agenda" icon="repeat" (closed)="closed.emit()">
      <p class="lf-intro">La cuota pasa a pertenecer al préstamo. Su importe en cada vencimiento sale del cuadro (cambia solo con las revisiones y amortizaciones) y la Agenda ya no permite editar el importe, las fechas ni el destino. El historial de la serie se conserva.</p>
      @if (options?.series_candidates?.length) {
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="calendar-check" />Usar una serie existente</h3>
          @for (series of options!.series_candidates; track series.id) {
            <div class="ls-row">
              <div>
                <p class="ls-title">{{ series.title }}</p>
                <p class="muted small">Desde {{ series.account_name }} · <span class="privacy-sensitive">{{ money(series.amount) }}</span>
                  @if (series.next_run_date) { · próxima el {{ date(series.next_run_date) }} }</p>
              </div>
              <button type="button" class="button button--primary button--small" [disabled]="feedback.busy()" (click)="adopt(series.id)">Usar esta serie</button>
            </div>
          }
        </section>
      }
      <form id="loan-series-form" class="txd-card" (ngSubmit)="create()">
        <h3 class="txd-card-title"><relay-icon name="plus" />{{ options?.series_candidates?.length ? 'O crear una nueva' : 'Crear la cuota' }}</h3>
        <label class="form-field">
          <span class="form-field__label">Nombre</span>
          <input class="form-field__input" name="title" [(ngModel)]="title" />
        </label>
        <label class="form-field">
          <span class="form-field__label">Se paga desde</span>
          <select class="form-field__input" name="source" required [(ngModel)]="source">
            @for (account of options?.source_accounts ?? []; track account.id) {
              <option [value]="account.id">{{ account.name }}</option>
            }
          </select>
        </label>
        @if (feedback.error(); as message) {
          <p class="alert alert--error" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
        }
      </form>
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
      <button dialog-actions type="submit" form="loan-series-form" class="button button--primary" [disabled]="feedback.busy() || !source">Crear cuota</button>
    </relay-catalog-dialog>
  `,
})
export class LoanSeriesDialog implements OnInit {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  readonly saved = output<void>();
  readonly closed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly money = loanMoney;
  protected readonly date = shortDate;
  protected title = '';
  protected source = '';

  ngOnInit(): void {
    const options = this.loan().write_options;
    this.title = options?.default_series_title ?? '';
    this.source = options?.source_accounts[0]?.id ?? '';
  }

  protected async adopt(seriesId: string): Promise<void> {
    const ok = await this.feedback.run(null, async () => {
      await this.loans.linkSeries(this.loan().account.id, { scheduled_payment_id: seriesId });
    });
    if (ok) this.saved.emit();
  }

  protected async create(): Promise<void> {
    const ok = await this.feedback.run(null, async () => {
      await this.loans.linkSeries(this.loan().account.id, { source_account_id: this.source, title: this.title.trim() });
    });
    if (ok) this.saved.emit();
  }
}
