import { Component, type OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { shortDate } from '../../core/format';
import {
  BONUS_KINDS,
  amountInput,
  type LoanBonus,
  type LoanDetail,
  type LoanPeriod,
  type LoanRevision,
  Loans,
  decimalField,
  decimalInput,
  loanPercent,
  rateComposition,
} from '../../core/loans';
import { Icon } from '../../shared/icon';
import { CatalogDialog } from '../settings/catalog-dialog';
import { ConfirmDialog } from '../settings/confirm-dialog';
import { Feedback } from '../settings/shared';

/** Shared look of the loan forms: two-column rows that stack on phones. */
export const LOAN_FORM_STYLES = `
  .lf-stack { display: flex; flex-direction: column; gap: 12px; }
  .lf-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .lf-grid > .wide { grid-column: 1 / -1; }
  .lf-intro { margin: 0; font-size: 13px; color: var(--text-secondary); }
  .lf-hint { margin: -4px 0 0; font-size: 12px; color: var(--text-secondary); }
  .lf-danger { margin-right: auto; }
  @media (max-width: 560px) { .lf-grid { grid-template-columns: minmax(0, 1fr); } }
`;

/** A rate period (tramo): fixed, or an index plus a spread, from a date. Classic loans/rate_periods/_form. */
@Component({
  selector: 'relay-loan-period-dialog',
  imports: [FormsModule, Icon, CatalogDialog, ConfirmDialog],
  styles: LOAN_FORM_STYLES,
  template: `
    <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="period() ? 'Editar tramo' : 'Nuevo tramo'" icon="layers" (closed)="closed.emit()">
      <form id="loan-period-form" class="txd-card" (ngSubmit)="save()">
        <p class="lf-intro">Un tramo define cómo se calcula el tipo desde su fecha de inicio hasta que empieza el siguiente. Pasar a tipo fijo o cambiar de banco es un tramo nuevo; las revisiones anteriores no cambian.</p>
        <div class="lf-grid">
          <label class="form-field">
            <span class="form-field__label">Fecha de inicio</span>
            <input class="form-field__input" type="date" name="starts_on" required [(ngModel)]="startsOn" />
          </label>
          <label class="form-field">
            <span class="form-field__label">Tipo de tramo</span>
            <select class="form-field__input" name="rate_kind" [(ngModel)]="kind">
              <option value="fixed">Fijo</option>
              <option value="variable">Variable</option>
            </select>
          </label>
          @if (kind === 'fixed') {
            <label class="form-field wide">
              <span class="form-field__label">Tipo fijo sin bonificar (%)</span>
              <input class="form-field__input" name="base_rate" inputmode="decimal" placeholder="2,70" required [(ngModel)]="baseRate" />
            </label>
          } @else {
            <label class="form-field">
              <span class="form-field__label">Índice de referencia</span>
              <select class="form-field__input" name="reference_index" [(ngModel)]="referenceIndex">
                <option value="euribor_12m">Euríbor 12 meses</option>
              </select>
            </label>
            <label class="form-field">
              <span class="form-field__label">Diferencial sin bonificar (%)</span>
              <input class="form-field__input" name="spread" inputmode="decimal" placeholder="1,80" required [(ngModel)]="spread" />
            </label>
          }
        </div>
        <p class="lf-hint">{{ kind === 'fixed' ? 'Se le restan las bonificaciones activas.' : 'El tipo es el índice más este diferencial, menos las bonificaciones activas.' }}</p>
        <div class="lf-grid">
          <label class="form-field">
            <span class="form-field__label">Revisión cada (meses)</span>
            <input class="form-field__input" type="number" min="1" max="120" name="review" required [(ngModel)]="review" />
          </label>
          <label class="form-field">
            <span class="form-field__label">Tipo mínimo (%)</span>
            <input class="form-field__input" name="floor_rate" inputmode="decimal" placeholder="0" [(ngModel)]="floorRate" />
          </label>
          <label class="form-field wide">
            <span class="form-field__label">Entidad (opcional)</span>
            <input class="form-field__input" name="lender_name" placeholder="Si cambias de banco" [(ngModel)]="lender" />
          </label>
        </div>
        <label class="toggle">
          <input type="checkbox" name="applies_bonuses" [(ngModel)]="appliesBonuses" />
          <span><strong>Aplica bonificaciones</strong><small class="muted">Desmárcalo si en este tramo no se descuentan.</small></span>
        </label>
        @if (feedback.error(); as message) {
          <p class="alert alert--error" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
        }
      </form>
      @if (period()) {
        <button dialog-actions type="button" class="button button--secondary lf-danger" [disabled]="feedback.busy()" (click)="confirming.set(true)">
          <relay-icon name="trash-2" />Eliminar
        </button>
      }
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
      <button dialog-actions type="submit" form="loan-period-form" class="button button--primary" [disabled]="feedback.busy()">Guardar tramo</button>
    </relay-catalog-dialog>
    @if (confirming()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar este tramo?" action="Eliminar tramo" [busy]="feedback.busy()"
        body="Sus revisiones calculadas se vuelven a registrar con los tramos que queden. Las confirmadas no cambian."
        (confirmed)="remove()" (cancelled)="confirming.set(false)" />
    }
  `,
})
export class LoanPeriodDialog implements OnInit {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  readonly period = input<LoanPeriod | null>(null);
  readonly saved = output<void>();
  readonly closed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly confirming = signal(false);
  protected startsOn = '';
  protected kind: 'fixed' | 'variable' = 'variable';
  protected baseRate = '';
  protected referenceIndex = 'euribor_12m';
  protected spread = '';
  protected review: number | string = 12;
  protected floorRate = '';
  protected lender = '';
  protected appliesBonuses = true;

  ngOnInit(): void {
    const period = this.period();
    if (period) {
      this.startsOn = period.starts_on;
      this.kind = period.rate_kind;
      this.baseRate = decimalField(period.base_rate);
      this.referenceIndex = period.reference_index ?? 'euribor_12m';
      this.spread = decimalField(period.spread);
      this.review = period.review_interval_months;
      this.floorRate = Number(period.floor_rate ?? 0) ? decimalField(period.floor_rate) : '';
      this.lender = period.lender_name ?? '';
      this.appliesBonuses = period.applies_bonuses;
    } else if (!this.loan().rate.periods.length) {
      // The first period opens with the loan.
      this.startsOn = this.loan().terms.origination_date ?? '';
    }
  }

  protected async save(): Promise<void> {
    const ok = await this.feedback.run(null, async () => {
      await this.loans.savePeriod(
        this.loan().account.id,
        {
          starts_on: this.startsOn,
          rate_kind: this.kind,
          base_rate: this.kind === 'fixed' ? decimalInput(this.baseRate) : '',
          reference_index: this.kind === 'variable' ? this.referenceIndex : '',
          spread: this.kind === 'variable' ? decimalInput(this.spread) : '',
          review_interval_months: this.review,
          floor_rate: decimalInput(this.floorRate) || '0',
          applies_bonuses: this.appliesBonuses,
          lender_name: this.lender.trim(),
        },
        this.period()?.id,
      );
    });
    if (ok) this.saved.emit();
  }

  protected async remove(): Promise<void> {
    const period = this.period();
    if (!period) return;
    const ok = await this.feedback.run(null, () => this.loans.deletePeriod(this.loan().account.id, period.id));
    this.confirming.set(false);
    if (ok) this.saved.emit();
  }
}

/** A bonus: points off the rate while a product is held. Classic loans/rate_bonuses/_form. */
@Component({
  selector: 'relay-loan-bonus-dialog',
  imports: [FormsModule, Icon, CatalogDialog, ConfirmDialog],
  styles: LOAN_FORM_STYLES,
  template: `
    <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="bonus() ? 'Editar bonificación' : 'Nueva bonificación'" icon="badge-check" (closed)="closed.emit()">
      <form id="loan-bonus-form" class="txd-card" (ngSubmit)="save()">
        <p class="lf-intro">Rebaja del tipo por tener contratado otro producto con el banco. Los cambios se aplican desde la próxima revisión; las revisiones registradas conservan las bonificaciones con las que se calcularon.</p>
        <div class="lf-grid">
          <label class="form-field wide">
            <span class="form-field__label">Nombre</span>
            <input class="form-field__input" name="name" required placeholder="Ej. Seguro de vida" [(ngModel)]="name" />
          </label>
          <label class="form-field wide">
            <span class="form-field__label">Producto</span>
            <select class="form-field__input" name="kind" [(ngModel)]="kind">
              @for (option of kinds; track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </label>
          <label class="form-field">
            <span class="form-field__label">Rebaja (puntos porcentuales)</span>
            <input class="form-field__input" name="points" inputmode="decimal" required placeholder="0,30" [(ngModel)]="points" />
          </label>
          <label class="form-field">
            <span class="form-field__label">Coste anual del producto</span>
            <input class="form-field__input" name="annual_cost" inputmode="decimal" placeholder="Opcional" [(ngModel)]="annualCost" />
          </label>
        </div>
        <p class="lf-hint">El coste es opcional: sirve para ver si la bonificación compensa.</p>
        <label class="toggle">
          <input type="checkbox" name="active" [(ngModel)]="active" />
          <span><strong>Activa</strong><small class="muted">Desactívala si dejas de tener el producto.</small></span>
        </label>
        @if (feedback.error(); as message) {
          <p class="alert alert--error" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
        }
      </form>
      @if (bonus()) {
        <button dialog-actions type="button" class="button button--secondary lf-danger" [disabled]="feedback.busy()" (click)="confirming.set(true)">
          <relay-icon name="trash-2" />Eliminar
        </button>
      }
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
      <button dialog-actions type="submit" form="loan-bonus-form" class="button button--primary" [disabled]="feedback.busy()">Guardar bonificación</button>
    </relay-catalog-dialog>
    @if (confirming()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar esta bonificación?" action="Eliminar" [busy]="feedback.busy()"
        body="Deja de aplicarse en las revisiones que aún no se han registrado."
        (confirmed)="remove()" (cancelled)="confirming.set(false)" />
    }
  `,
})
export class LoanBonusDialog implements OnInit {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  readonly bonus = input<LoanBonus | null>(null);
  readonly saved = output<void>();
  readonly closed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly confirming = signal(false);
  protected readonly kinds = BONUS_KINDS;
  protected name = '';
  protected kind = 'other';
  protected points = '';
  protected annualCost = '';
  protected active = true;

  ngOnInit(): void {
    const bonus = this.bonus();
    if (!bonus) return;
    this.name = bonus.name;
    this.kind = bonus.kind;
    this.points = decimalField(bonus.points);
    this.annualCost = bonus.annual_cost ? decimalField(bonus.annual_cost.amount) : '';
    this.active = bonus.active;
  }

  protected async save(): Promise<void> {
    const ok = await this.feedback.run(null, async () => {
      await this.loans.saveBonus(
        this.loan().account.id,
        { name: this.name.trim(), kind: this.kind, points: decimalInput(this.points), annual_cost: amountInput(this.annualCost), active: this.active },
        this.bonus()?.id,
      );
    });
    if (ok) this.saved.emit();
  }

  protected async remove(): Promise<void> {
    const bonus = this.bonus();
    if (!bonus) return;
    const ok = await this.feedback.run(null, () => this.loans.deleteBonus(this.loan().account.id, bonus.id));
    this.confirming.set(false);
    if (ok) this.saved.emit();
  }
}

/** A recorded revision checked against the lender's notice (confirmed), or recorded again. Classic rate_revisions/edit. */
@Component({
  selector: 'relay-loan-revision-dialog',
  imports: [FormsModule, Icon, CatalogDialog, ConfirmDialog],
  styles: LOAN_FORM_STYLES,
  template: `
    @let item = revision();
    <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="'Revisión del ' + date(item.effective_on)" icon="clock" (closed)="closed.emit()">
      <form id="loan-revision-form" class="txd-card" (ngSubmit)="save()">
        <p class="lf-intro">Corrige esta revisión con los datos de la comunicación del banco. Al guardarla queda confirmada y ningún recálculo la vuelve a tocar.</p>
        <p class="muted small">Calculada: {{ composition(item) }} = {{ percent(item.rate) }}</p>
        <div class="lf-grid">
          @if (item.rate_kind === 'variable') {
            <label class="form-field">
              <span class="form-field__label">Valor del índice (%)</span>
              <input class="form-field__input" name="index_value" inputmode="decimal" [(ngModel)]="indexValue" />
            </label>
          }
          <label class="form-field" [class.wide]="item.rate_kind !== 'variable'">
            <span class="form-field__label">Tipo aplicado (%)</span>
            <input class="form-field__input" name="rate" inputmode="decimal" required [(ngModel)]="rate" />
          </label>
        </div>
        @if (feedback.error(); as message) {
          <p class="alert alert--error" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
        }
      </form>
      <button dialog-actions type="button" class="button button--secondary lf-danger" [disabled]="feedback.busy()" (click)="confirming.set(true)">
        <relay-icon name="rotate-ccw" />Recalcular
      </button>
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
      <button dialog-actions type="submit" form="loan-revision-form" class="button button--primary" [disabled]="feedback.busy()">Confirmar revisión</button>
    </relay-catalog-dialog>
    @if (confirming()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Recalcular esta revisión?" action="Recalcular" [busy]="feedback.busy()"
        body="Se elimina y se vuelve a registrar con los tramos, bonificaciones y valores del índice actuales."
        (confirmed)="remove()" (cancelled)="confirming.set(false)" />
    }
  `,
})
export class LoanRevisionDialog implements OnInit {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  readonly revision = input.required<LoanRevision>();
  readonly saved = output<void>();
  readonly closed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly confirming = signal(false);
  protected readonly date = shortDate;
  protected readonly percent = loanPercent;
  protected readonly composition = rateComposition;
  protected rate = '';
  protected indexValue = '';

  ngOnInit(): void {
    this.rate = decimalField(this.revision().rate);
    this.indexValue = decimalField(this.revision().index_value);
  }

  protected async save(): Promise<void> {
    const id = this.revision().id;
    if (!id) return;
    const ok = await this.feedback.run(null, async () => {
      await this.loans.confirmRevision(this.loan().account.id, id, {
        rate: decimalInput(this.rate),
        ...(this.revision().rate_kind === 'variable' ? { index_value: decimalInput(this.indexValue) } : {}),
      });
    });
    if (ok) this.saved.emit();
  }

  protected async remove(): Promise<void> {
    const id = this.revision().id;
    if (!id) return;
    const ok = await this.feedback.run(null, () => this.loans.deleteRevision(this.loan().account.id, id));
    this.confirming.set(false);
    if (ok) this.saved.emit();
  }
}

/** A monthly index value typed from the lender's notice or the BOE (super admins). Classic reference_rates/new. */
@Component({
  selector: 'relay-loan-index-dialog',
  imports: [FormsModule, Icon, CatalogDialog],
  styles: LOAN_FORM_STYLES,
  template: `
    <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Añadir valor del índice" icon="chart-line" (closed)="closed.emit()">
      <form id="loan-index-form" class="txd-card" (ngSubmit)="save()">
        <p class="lf-intro">El valor mensual publicado del índice, tal y como aparece en la comunicación del banco o en el BOE. Los valores del índice son comunes a toda la instalación.</p>
        <div class="lf-grid">
          <label class="form-field wide">
            <span class="form-field__label">Índice</span>
            <select class="form-field__input" name="index_key" [(ngModel)]="indexKey">
              <option value="euribor_12m">Euríbor 12 meses</option>
            </select>
          </label>
          <label class="form-field">
            <span class="form-field__label">Mes</span>
            <input class="form-field__input" type="month" name="month" required [(ngModel)]="month" />
          </label>
          <label class="form-field">
            <span class="form-field__label">Valor (%)</span>
            <input class="form-field__input" name="value" inputmode="decimal" required placeholder="2,207" [(ngModel)]="value" />
          </label>
        </div>
        @if (feedback.error(); as message) {
          <p class="alert alert--error" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
        }
      </form>
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
      <button dialog-actions type="submit" form="loan-index-form" class="button button--primary" [disabled]="feedback.busy()">Guardar valor</button>
    </relay-catalog-dialog>
  `,
})
export class LoanIndexDialog implements OnInit {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  readonly saved = output<void>();
  readonly closed = output<void>();
  protected readonly feedback = new Feedback();
  protected indexKey = 'euribor_12m';
  protected month = '';
  protected value = '';

  ngOnInit(): void {
    this.indexKey = this.loan().rate.index?.key ?? 'euribor_12m';
    // Last month: the value a revision this month takes.
    const [year, month] = this.loan().as_of.split('-').map(Number);
    const previous = new Date(year, month - 2, 1);
    this.month = `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`;
  }

  protected async save(): Promise<void> {
    const ok = await this.feedback.run(null, async () => {
      await this.loans.addIndexValue(this.loan().account.id, { index_key: this.indexKey, month: this.month, value: decimalInput(this.value) });
    });
    if (ok) this.saved.emit();
  }
}

/** Index values the rates tab lists: the latest six, newest first. Exported for tests. */
export function latestIndexValues(loan: LoanDetail, count = 6): { month: string; value: string; source: string }[] {
  return [...(loan.rate.index?.history ?? [])].reverse().slice(0, count);
}

export const INDEX_SOURCES: Record<string, string> = { ecb: 'BCE', manual: 'Manual', boe: 'BOE' };

