import { Component, type OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { isoDate } from '../../core/format';
import { LOAN_SUBTYPES, type LoanDetail, type LoanTermsInput, Loans, amountInput, decimalField, decimalInput } from '../../core/loans';
import { Icon } from '../../shared/icon';
import { CatalogDialog } from '../settings/catalog-dialog';
import { Feedback } from '../settings/shared';
import { LOAN_FORM_STYLES } from './loan-rate-forms';

interface RateChangeRow {
  effective_date: string;
  rate: string;
}

/** The terms the form sends: blanks as blanks (they clear the field), decimals the API way. Exported for tests. */
export function termsPayload(form: {
  name: string;
  subtype: string;
  initialBalance: string;
  interestRate: string;
  rateType: string;
  termMonths: string | number;
  startDate: string;
  downPayment: string;
  accrual: 'monthly' | 'daily';
  tracking: boolean;
  insuranceRate: string;
  insuranceType: string;
  changes: RateChangeRow[];
}): LoanTermsInput {
  const payload: LoanTermsInput = {
    name: form.name.trim(),
    subtype: form.subtype,
    initial_balance: amountInput(form.initialBalance),
    interest_rate: decimalInput(form.interestRate),
    rate_type: form.rateType,
    term_months: String(form.termMonths ?? '').trim(),
    start_date: form.startDate,
    down_payment: amountInput(form.downPayment),
    interest_accrual: form.accrual,
    interest_tracking: form.tracking,
    insurance_rate: decimalInput(form.insuranceRate),
    insurance_rate_type: form.insuranceType,
  };
  // Rate changes only mean something on a variable loan; a fixed one keeps its stored rows.
  if (form.rateType && form.rateType !== 'fixed') {
    payload.rate_changes = form.changes
      .filter((row) => row.effective_date || row.rate)
      .map((row) => ({ effective_date: row.effective_date, rate: decimalInput(row.rate) }));
  }
  return payload;
}

/**
 * The loan's terms, as the classic loan form (loans/_form): what was borrowed
 * and when, the rate and how interest accrues, insurance and, for a variable
 * loan without rate periods, its recorded rate changes. Without `loan` it
 * creates a new loan account with them.
 */
@Component({
  selector: 'relay-loan-terms-dialog',
  imports: [FormsModule, Icon, CatalogDialog],
  styles: `
    ${LOAN_FORM_STYLES}
    .lt-change { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 8px; align-items: end; }
  `,
  template: `
    @let data = loan();
    <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="data ? 'Editar condiciones' : 'Nuevo préstamo'" icon="file-text" [wide]="true" (closed)="closed.emit()">
      <form id="loan-terms-form" class="lf-stack" (ngSubmit)="save()">
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="landmark" />Préstamo</h3>
          <div class="lf-grid">
            <label class="form-field">
              <span class="form-field__label">Nombre</span>
              <input class="form-field__input" name="name" required placeholder="Ej. Hipoteca" [(ngModel)]="name" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Tipo de préstamo</span>
              <select class="form-field__input" name="subtype" [(ngModel)]="subtype">
                <option value="">Ninguno</option>
                @for (option of subtypes; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            </label>
            @if (!data) {
              <label class="form-field">
                <span class="form-field__label">Deuda actual</span>
                <input class="form-field__input" name="balance" inputmode="decimal" required placeholder="150.000,00" [(ngModel)]="balance" />
              </label>
              <label class="form-field">
                <span class="form-field__label">Deuda a fecha de</span>
                <input class="form-field__input" type="date" name="opening" [max]="today" [(ngModel)]="opening" />
              </label>
              <label class="form-field wide">
                <span class="form-field__label">Entidad (opcional)</span>
                <input class="form-field__input" name="institution" placeholder="Ej. Bankinter" [(ngModel)]="institution" />
              </label>
            }
          </div>
        </section>

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="file-text" />Contrato</h3>
          <div class="lf-grid">
            <label class="form-field">
              <span class="form-field__label">Capital prestado</span>
              <input class="form-field__input" name="initial_balance" inputmode="decimal" placeholder="157.500,00" [(ngModel)]="initialBalance" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Entrada aportada</span>
              <input class="form-field__input" name="down_payment" inputmode="decimal" placeholder="Opcional" [(ngModel)]="downPayment" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Fecha de inicio</span>
              <input class="form-field__input" type="date" name="start_date" [max]="today" [(ngModel)]="startDate" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Plazo (meses)</span>
              <input class="form-field__input" type="number" min="1" max="1200" name="term_months" placeholder="360" [(ngModel)]="termMonths" />
            </label>
          </div>
          <p class="lf-hint">La fecha de inicio es cuando se firmó y se entregó el dinero; vacía, se usa la de apertura de la cuenta.</p>
          <div class="lf-grid">
            <label class="form-field">
              <span class="form-field__label">Tipo de interés (%)</span>
              <input class="form-field__input" name="interest_rate" inputmode="decimal" placeholder="1,50" [(ngModel)]="interestRate" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Tipo</span>
              <select class="form-field__input" name="rate_type" [(ngModel)]="rateType">
                <option value="fixed">Fijo</option>
                <option value="variable">Variable</option>
                <option value="adjustable">Ajustable</option>
                @if (otherRateType) {
                  <option [value]="otherRateType">{{ otherRateType }}</option>
                }
              </select>
            </label>
            <label class="form-field wide">
              <span class="form-field__label">Cálculo de intereses</span>
              <select class="form-field__input" name="accrual" [(ngModel)]="accrual">
                <option value="monthly">Mensual (tipo / 12)</option>
                <option value="daily">Diario (días reales / 365)</option>
              </select>
            </label>
          </div>
          @if (data?.rate?.structured) {
            <p class="lf-hint">Este préstamo usa tramos: el tipo sale de la pestaña Tipos de interés, no de este campo.</p>
          }
          <label class="toggle">
            <input type="checkbox" name="tracking" [(ngModel)]="tracking" />
            <span><strong>Registrar los intereses en esta cuenta</strong>
              <small class="muted">Carga los intereses de cada cuota en el préstamo el día de su vencimiento, para que la deuda coincida con la del banco.
                La cuenta queda cerrada al contrato: solo admite la cuota de su serie de Agenda, las amortizaciones registradas aquí y esos intereses.</small></span>
          </label>
        </section>

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="shield" />Seguro</h3>
          <div class="lf-grid">
            <label class="form-field">
              <span class="form-field__label">Tipo del seguro (% anual)</span>
              <input class="form-field__input" name="insurance_rate" inputmode="decimal" placeholder="Opcional" [(ngModel)]="insuranceRate" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Tipo de seguro</span>
              <select class="form-field__input" name="insurance_type" [(ngModel)]="insuranceType">
                <option value="">Ninguno</option>
                <option value="level_term">Nivelado</option>
                <option value="decreasing_life">Decreciente</option>
              </select>
            </label>
          </div>
          <p class="lf-hint">La prima que cobra el banco junto a la cuota: cuenta en el coste total, no en la amortización.</p>
        </section>

        @if (rateType !== 'fixed' && !data?.rate?.structured) {
          <section class="txd-card">
            <h3 class="txd-card-title"><relay-icon name="clock" />Cambios de tipo</h3>
            <p class="lf-hint">Cada fila fija el tipo que se aplica desde su fecha hasta la siguiente. En préstamos con tramos no se usan.</p>
            @for (row of changes(); track $index; let index = $index) {
              <div class="lt-change">
                <label class="form-field">
                  <span class="form-field__label">Desde</span>
                  <input class="form-field__input" type="date" [name]="'change_date_' + index" [(ngModel)]="row.effective_date" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Tipo (%)</span>
                  <input class="form-field__input" inputmode="decimal" [name]="'change_rate_' + index" [(ngModel)]="row.rate" />
                </label>
                <button type="button" class="icon-button" aria-label="Quitar este cambio" (click)="removeChange(index)"><relay-icon name="x" /></button>
              </div>
            } @empty {
              <p class="muted small">Sin cambios registrados.</p>
            }
            <button type="button" class="button button--secondary button--small" (click)="addChange()"><relay-icon name="plus" />Añadir cambio de tipo</button>
          </section>
        }

        @if (data?.terms?.contract_managed) {
          <p class="alert alert--info"><relay-icon name="lock" />Contrato cerrado: al guardar se recalculan los intereses registrados y la cuota de Agenda.</p>
        }
        @if (feedback.error(); as message) {
          <p class="alert alert--error" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
        }
      </form>
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
      <button dialog-actions type="submit" form="loan-terms-form" class="button button--primary" [disabled]="feedback.busy() || !name.trim()">
        {{ data ? 'Guardar condiciones' : 'Crear préstamo' }}
      </button>
    </relay-catalog-dialog>
  `,
})
export class LoanTermsDialog implements OnInit {
  private readonly loans = inject(Loans);
  /** The loan to edit; none creates a new one. */
  readonly loan = input<LoanDetail | null>(null);
  readonly saved = output<LoanDetail>();
  readonly closed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly subtypes = LOAN_SUBTYPES;
  protected readonly today = isoDate(new Date());
  protected readonly changes = signal<RateChangeRow[]>([]);
  protected name = '';
  protected subtype = '';
  protected balance = '';
  protected opening = isoDate(new Date());
  protected institution = '';
  protected initialBalance = '';
  protected downPayment = '';
  protected startDate = '';
  protected termMonths: string | number = '';
  protected interestRate = '';
  protected rateType = 'fixed';
  /** A provider's own rate type, kept so saving does not replace it. */
  protected otherRateType = '';
  protected accrual: 'monthly' | 'daily' = 'monthly';
  protected tracking = false;
  protected insuranceRate = '';
  protected insuranceType = '';

  ngOnInit(): void {
    const data = this.loan();
    if (!data) return;
    const terms = data.terms;
    this.name = data.account.name;
    this.subtype = terms.subtype ?? '';
    this.initialBalance = decimalField(terms.initial_balance);
    this.downPayment = terms.down_payment ? decimalField(terms.down_payment.amount) : '';
    this.startDate = terms.start_date ?? '';
    this.termMonths = terms.term_months ?? '';
    this.interestRate = decimalField(terms.interest_rate);
    this.rateType = terms.rate_type ?? 'fixed';
    if (!['fixed', 'variable', 'adjustable'].includes(this.rateType)) this.otherRateType = this.rateType;
    this.accrual = terms.interest_accrual;
    this.tracking = terms.interest_tracking;
    this.insuranceRate = decimalField(terms.insurance_rate);
    this.insuranceType = terms.insurance_rate_type ?? '';
    this.changes.set(terms.rate_changes.map((row) => ({ effective_date: row.effective_date, rate: decimalField(row.rate) })));
  }

  protected addChange(): void {
    this.changes.update((rows) => [...rows, { effective_date: '', rate: '' }]);
  }

  protected removeChange(index: number): void {
    this.changes.update((rows) => rows.filter((_, position) => position !== index));
  }

  protected async save(): Promise<void> {
    const terms = termsPayload({
      name: this.name,
      subtype: this.subtype,
      initialBalance: this.initialBalance,
      interestRate: this.interestRate,
      rateType: this.rateType,
      termMonths: this.termMonths,
      startDate: this.startDate,
      downPayment: this.downPayment,
      accrual: this.accrual,
      tracking: this.tracking,
      insuranceRate: this.insuranceRate,
      insuranceType: this.insuranceType,
      changes: this.changes(),
    });
    // A structured loan takes its rate from its periods; its stored changes are left as they are.
    if (this.loan()?.rate.structured) delete terms.rate_changes;
    let result: LoanDetail | null = null;
    const data = this.loan();
    const ok = await this.feedback.run(null, async () => {
      result = data
        ? await this.loans.update(data.account.id, terms)
        : await this.loans.create({
            ...terms,
            name: this.name.trim(),
            balance: amountInput(this.balance) || '0',
            ...(this.institution.trim() ? { institution_name: this.institution.trim() } : {}),
            ...(this.opening ? { opening_balance_date: this.opening } : {}),
          });
    });
    if (ok && result) this.saved.emit(result);
  }
}
