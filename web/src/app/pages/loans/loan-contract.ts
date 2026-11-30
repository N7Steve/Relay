import { Component, computed, inject, input, output, signal } from '@angular/core';
import { shortDate } from '../../core/format';
import { type LoanDetail, type LoanPrepayment, Loans, PREPAYMENT_MODES, RATE_TYPES, loanMoney, loanPercent, monthsLabel } from '../../core/loans';
import { Icon } from '../../shared/icon';
import { ConfirmDialog } from '../settings/confirm-dialog';
import { Feedback } from '../settings/shared';
import { LoanInterest } from './loan-interest';
import { LoanPrepaymentDialog, LoanSeriesDialog } from './loan-money-forms';
import { LoanTermsDialog } from './loan-terms-form';

/** Classic Prepayments section: extra repayments and the choice recorded for each, recorded and removed here. */
@Component({
  selector: 'relay-loan-prepayments',
  imports: [Icon, ConfirmDialog, LoanPrepaymentDialog],
  template: `
    @let data = loan();
    @if (feedback.notice(); as notice) {
      <p class="alert alert--ok" role="status"><relay-icon name="check" />{{ notice }}</p>
    }
    @if (feedback.error(); as message) {
      <p class="alert alert--error" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
    }
    <section class="card">
      <header class="card-header">
        <h2>Amortizaciones anticipadas</h2>
        @if (data.can_edit && data.schedule) {
          <button type="button" class="button button--primary button--small" (click)="adding.set(true)"><relay-icon name="plus" />Registrar</button>
        }
      </header>
      @if (data.prepayments.length) {
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Fecha</th><th>Importe</th><th>Modalidad</th><th>Comisión</th><th>Movimiento</th>@if (data.can_edit) { <th aria-label="Acciones"></th> }</tr></thead>
            <tbody>
              @for (prepayment of data.prepayments; track prepayment.id) {
                <tr>
                  <td>{{ date(prepayment.paid_on) }}</td>
                  <td class="loan-left privacy-sensitive"><strong>{{ money(prepayment.amount) }}</strong></td>
                  <td><span class="loan-tag" data-tone="info">{{ mode(prepayment.mode) }}</span></td>
                  <td class="privacy-sensitive">{{ money(prepayment.fee) }}</td>
                  <td>
                    <span class="loan-tag" [attr.data-tone]="prepayment.linked ? 'success' : 'warning'">{{ prepayment.linked ? 'Recibido' : 'Sin movimiento' }}</span>
                  </td>
                  @if (data.can_edit) {
                    <td><button type="button" class="link" (click)="removing.set(prepayment)">Eliminar</button></td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
        <p class="muted small">El cuadro de amortización ya incluye estas amortizaciones. "Sin movimiento" indica que el dinero aún no ha llegado a la cuenta del préstamo.</p>
      } @else {
        <p class="muted">No hay amortizaciones anticipadas registradas. Prueba el efecto de una en el simulador.</p>
      }
    </section>

    @if (adding()) {
      <relay-loan-prepayment-dialog animate.leave="motion-dialog-leave" [loan]="data" (saved)="saved()" (closed)="adding.set(false)" />
    }
    @if (removing(); as prepayment) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar esta amortización?" action="Eliminar" [busy]="feedback.busy()"
        [body]="data.terms.contract_managed
          ? 'Se elimina la amortización y también su transferencia: el contrato deja de contar con ese dinero y el cuadro se recalcula.'
          : 'Se elimina la amortización del cuadro, que se recalcula. El movimiento de la cuenta, si lo hay, se conserva.'"
        (confirmed)="remove(prepayment)" (cancelled)="removing.set(null)" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    .alert { margin: 0; }
  `,
})
export class LoanPrepayments {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  /** A write went through: the page reloads the loan. */
  readonly changed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly adding = signal(false);
  protected readonly removing = signal<LoanPrepayment | null>(null);
  protected readonly money = loanMoney;
  protected readonly date = shortDate;

  protected mode(value: string): string {
    return PREPAYMENT_MODES[value] ?? value;
  }

  protected saved(): void {
    this.adding.set(false);
    this.feedback.flash('Amortización registrada');
    this.changed.emit();
  }

  protected async remove(prepayment: LoanPrepayment): Promise<void> {
    const ok = await this.feedback.run('Amortización eliminada', () => this.loans.deletePrepayment(this.loan().account.id, prepayment.id));
    this.removing.set(null);
    if (ok) this.changed.emit();
  }
}

/**
 * Contract terms plus classic Contract section: how money reaches the loan,
 * anything the contract does not explain (removable here) and the interest it
 * posted.
 */
@Component({
  selector: 'relay-loan-contract',
  imports: [Icon, ConfirmDialog, LoanTermsDialog, LoanSeriesDialog, LoanInterest],
  template: `
    @let data = loan();
    <div class="loan-section">
      @if (feedback.notice(); as notice) {
        <p class="alert alert--ok" role="status"><relay-icon name="check" />{{ notice }}</p>
      }
      @if (feedback.error(); as message) {
        <p class="alert alert--error" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
      }
      <section class="card">
        <header class="card-header"><h2>Contrato</h2>
          @if (data.can_edit) { <button type="button" class="button button--secondary button--small" (click)="editing.set(true)"><relay-icon name="pencil-line" />Editar condiciones</button> }</header>
        <dl class="detail-list ct-terms">
          <div><dt>Capital prestado</dt><dd class="privacy-sensitive">{{ money(data.summary.original_principal) }}</dd></div>
          <div><dt>Fecha de firma</dt><dd>{{ optionalDate(data.terms.origination_date) }}</dd></div>
          <div><dt>Vencimiento</dt><dd>{{ optionalDate(data.terms.maturity_date) }}</dd></div>
          <div><dt>Plazo</dt><dd>{{ months(data.terms.term_months) }} ({{ data.terms.term_months ?? '—' }} cuotas)</dd></div>
          <div><dt>Transcurrido</dt><dd>{{ months(data.terms.months_elapsed) }}</dd></div>
          <div><dt>Tipo</dt><dd>{{ rateType() }}</dd></div>
          <div><dt>Devengo</dt><dd>{{ data.terms.interest_accrual === 'daily' ? 'Diario: capital × tipo × días / 365 (366 en bisiesto)' : 'Mensual: tipo / 12' }}</dd></div>
          <div><dt>Intereses en la cuenta</dt><dd>{{ data.terms.interest_tracking ? 'Se registran automáticamente' : 'No se registran' }}</dd></div>
          @if (data.terms.down_payment) { <div><dt>Entrada aportada</dt><dd class="privacy-sensitive">{{ money(data.terms.down_payment) }}</dd></div> }
          @if (data.terms.insurance_rate) { <div><dt>Seguro</dt><dd>{{ percent(data.terms.insurance_rate) }} anual</dd></div> }
        </dl>
        @if (data.terms.contract_managed) {
          <p class="alert alert--info"><relay-icon name="lock" />Contrato cerrado: la cuenta solo admite la cuota del préstamo, las amortizaciones registradas desde él y los intereses que calcula.</p>
        }
      </section>

      <section class="card">
        <header class="card-header"><h2>Cuota y movimientos</h2></header>
        @if (data.contract.series; as series) {
          <div class="ct-series">
            <div>
              <p><strong>{{ series.title }}</strong></p>
              <p class="muted small">{{ series.source_account_name }} → {{ data.account.name }} · gestionada por el préstamo</p>
            </div>
            @if (series.next_run_date) {
              <div class="ct-next">
                <p class="muted small">{{ date(series.next_run_date) }}</p>
                <p class="figure privacy-sensitive">{{ money(series.next_amount) }}</p>
              </div>
            }
          </div>
        } @else {
          <p class="alert" [class.alert--error]="data.contract.managed" [class.alert--info]="!data.contract.managed">
            <relay-icon name="info" />La cuota todavía no está vinculada a una serie de Agenda. Vincúlala para que el préstamo pueda recibir sus cuotas.
          </p>
          @if (data.can_edit && data.schedule) {
            <button type="button" class="button button--secondary ct-link" (click)="linking.set(true)"><relay-icon name="repeat" />Vincular cuota de Agenda</button>
          }
        }

        @if (data.contract.foreign_entries.length) {
          <p class="alert alert--error"><relay-icon name="triangle-alert" />Movimientos ajenos al contrato: están en la cuenta del préstamo pero no son cuotas, amortizaciones ni intereses suyos.
            Alteran la deuda y los intereses calculados; elimínalos si no deben estar.</p>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Fecha</th><th>Concepto</th><th>Importe</th>@if (data.can_edit) { <th aria-label="Acciones"></th> }</tr></thead>
              <tbody>
                @for (entry of data.contract.foreign_entries; track entry.id) {
                  <tr>
                    <td>{{ date(entry.date) }}</td><td>{{ entry.name }}</td><td class="privacy-sensitive">{{ money(entry.amount) }}</td>
                    @if (data.can_edit) { <td><button type="button" class="link" (click)="removing.set(entry)">Eliminar</button></td> }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>

      @if (data.terms.interest_tracking) {
        <relay-loan-interest [loanId]="data.account.id" [currency]="data.summary.currency" [version]="version()" />
      }
    </div>

    @if (editing()) {
      <relay-loan-terms-dialog animate.leave="motion-dialog-leave" [loan]="data" (saved)="saved('Condiciones guardadas', editing)" (closed)="editing.set(false)" />
    }
    @if (linking()) {
      <relay-loan-series-dialog animate.leave="motion-dialog-leave" [loan]="data" (saved)="saved('La cuota de Agenda pertenece ahora al préstamo', linking)" (closed)="linking.set(false)" />
    }
    @if (removing(); as entry) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar este movimiento?" action="Eliminar" [busy]="feedback.busy()"
        [body]="'«' + entry.name + '» se elimina de la cuenta del préstamo y la deuda y los intereses se recalculan.'"
        (confirmed)="removeEntry(entry.id)" (cancelled)="removing.set(null)" />
    }
  `,
  styles: `
    .ct-terms { padding: 0; }
    .ct-series { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 12px;
      border-radius: 8px; background-color: var(--color-container-inset); }
    .ct-next { text-align: right; }
    .ct-link { align-self: flex-start; }
    .alert { margin: 0; }
    .card-header .icon, .alert .icon { flex-shrink: 0; }
  `,
})
export class LoanContract {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  /** Bumped by the page after each reload, so the interest list follows. */
  readonly version = input(0);
  /** A write went through: the page reloads the loan. */
  readonly changed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly editing = signal(false);
  protected readonly linking = signal(false);
  protected readonly removing = signal<{ id: string; name: string } | null>(null);
  protected readonly money = loanMoney;
  protected readonly percent = loanPercent;
  protected readonly months = monthsLabel;
  protected readonly date = shortDate;
  protected readonly rateType = computed(() => {
    const type = this.loan().terms.rate_type;
    return type ? (RATE_TYPES[type] ?? type) : '—';
  });

  protected saved(message: string, dialog: { set(value: false): void }): void {
    dialog.set(false);
    this.feedback.flash(message);
    this.changed.emit();
  }

  protected async removeEntry(entryId: string): Promise<void> {
    const ok = await this.feedback.run('Movimiento eliminado', () => this.loans.removeForeignEntry(this.loan().account.id, entryId));
    this.removing.set(null);
    if (ok) this.changed.emit();
  }

  protected optionalDate(value: string | null): string {
    return value ? shortDate(value) : '—';
  }
}
