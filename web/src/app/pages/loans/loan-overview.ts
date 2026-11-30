import { Component, computed, input } from '@angular/core';
import { shortDate } from '../../core/format';
import { type LoanDetail, RATE_TYPES, loanMoney, loanPercent, monthsLabel } from '../../core/loans';
import { LoanBalanceChart } from './loan-balance-chart';

const LEVERAGE: Record<string, { label: string; tone: string }> = {
  conservative: { label: 'Conservador', tone: 'success' },
  moderate: { label: 'Moderado', tone: 'warning' },
  high: { label: 'Alto', tone: 'danger' },
};

/** Classic Overview tab: what is owed and repaid, the instalment split, the balance chart and the contract terms. */
@Component({
  selector: 'relay-loan-overview',
  imports: [LoanBalanceChart],
  template: `
    @let data = loan();
    <div class="loan-section">
      <div class="lo-top">
        <section class="card">
          <div class="lo-debt">
            <div>
              <p class="label">Capital pendiente</p>
              <p class="hero-value privacy-sensitive">{{ money(data.summary.current_debt) }}</p>
              @if (data.terms.remaining_months) {
                <p class="muted small">Quedan {{ data.terms.remaining_months }} cuotas ({{ months(data.terms.remaining_months) }})</p>
              }
            </div>
            @if (data.summary.repaid_ratio !== null) {
              <div class="lo-ring" [style.--repaid]="repaid() + '%'" role="img" [attr.aria-label]="repaid() + ' % amortizado'">
                <div>
                  <strong>{{ repaid() }} %</strong>
                  <span>amortizado</span>
                  <span class="privacy-sensitive">de {{ money(data.summary.original_principal) }}</span>
                </div>
              </div>
            }
          </div>
          @if (data.summary.principal_repaid) {
            <div class="lo-paid">
              <div>
                <p class="label"><span class="loan-dot loan-dot--principal"></span>Capital amortizado</p>
                <p class="figure privacy-sensitive">{{ money(data.summary.principal_repaid) }}</p>
              </div>
              <div>
                <p class="label"><span class="loan-dot loan-dot--interest"></span>Intereses pagados</p>
                <p class="figure privacy-sensitive">{{ money(data.summary.interest_paid) }}</p>
              </div>
            </div>
          }
        </section>

        <section class="card">
          @if (data.current_instalment; as instalment) {
            <div>
              <p class="label">Cuota nº {{ instalment.number }} · {{ date(instalment.date) }}</p>
              <p class="hero-value privacy-sensitive">{{ money(instalment.total) }}</p>
            </div>
            <div class="loan-split" aria-hidden="true">
              <span class="principal" [style.width.%]="instalment.ratios.principal * 100"></span>
              <span class="interest" [style.width.%]="instalment.ratios.interest * 100"></span>
              <span class="insurance" [style.width.%]="instalment.ratios.insurance * 100"></span>
            </div>
            <dl class="stack">
              <div class="loan-row"><dt><span class="loan-dot loan-dot--principal"></span>Capital</dt>
                <dd class="privacy-sensitive">{{ money(instalment.principal) }} <span class="muted">{{ share(instalment.ratios.principal) }}</span></dd></div>
              <div class="loan-row"><dt><span class="loan-dot loan-dot--interest"></span>Intereses</dt>
                <dd class="privacy-sensitive">{{ money(instalment.interest) }} <span class="muted">{{ share(instalment.ratios.interest) }}</span></dd></div>
              @if (instalment.ratios.insurance > 0) {
                <div class="loan-row"><dt><span class="loan-dot loan-dot--insurance"></span>Seguro</dt>
                  <dd class="privacy-sensitive">{{ money(instalment.insurance) }} <span class="muted">{{ share(instalment.ratios.insurance) }}</span></dd></div>
              }
            </dl>
          } @else {
            <p class="label">Próxima cuota</p>
            <p class="muted">No quedan cuotas pendientes en el cuadro.</p>
          }
        </section>
      </div>

      @if (data.schedule) {
        <relay-loan-balance-chart [loanId]="data.account.id" [currency]="data.summary.currency" [version]="version()" />
      }

      <section class="card">
        <header class="card-header"><h2>Condiciones</h2><span class="muted small">Lo que dice el contrato y cómo va hoy</span></header>
        <div class="loan-grid">
          <div class="loan-tile"><span class="label">Capital inicial</span><span class="figure privacy-sensitive">{{ money(data.summary.original_principal) }}</span></div>
          <div class="loan-tile"><span class="label">Tipo de interés actual</span><span class="figure">{{ percent(data.rate.current_rate) }}</span></div>
          <div class="loan-tile"><span class="label">Cuota actual</span><span class="figure privacy-sensitive">{{ money(data.summary.payment) }}</span></div>
          <div class="loan-tile"><span class="label">Plazo</span><span class="figure">{{ months(data.terms.term_months) }}</span></div>
          <div class="loan-tile"><span class="label">Inicio</span><span class="figure">{{ optionalDate(data.terms.origination_date) }}</span></div>
          <div class="loan-tile"><span class="label">Fin según contrato</span><span class="figure">{{ optionalDate(data.terms.original_payoff_date) }}</span></div>
          <div class="loan-tile"><span class="label">Tipo</span><span class="figure">{{ rateType() }}</span></div>
          <div class="loan-tile"><span class="label">Devengo de intereses</span><span class="figure">{{ data.terms.interest_accrual === 'daily' ? 'Diario (días/365)' : 'Mensual' }}</span></div>
          <div class="loan-tile">
            <span class="label">{{ data.terms.insurance ? 'Coste total con seguros' : 'Coste total' }}</span>
            <span class="figure privacy-sensitive">{{ money(data.terms.total_cost) }}</span>
          </div>
          @if (data.terms.insurance) {
            <div class="loan-tile"><span class="label">Total en seguros</span><span class="figure privacy-sensitive">{{ money(data.terms.total_insurance) }}</span></div>
          } @else if (positive(data.terms.insurance_rate)) {
            <div class="loan-tile"><span class="label">Seguro</span><span class="figure">{{ percent(data.terms.insurance_rate) }} anual</span></div>
          }
          @if (data.terms.leverage_ratio !== null && data.terms.leverage_band) {
            <div class="loan-tile">
              <span class="label">Apalancamiento</span>
              <span class="figure" [class.loan-good]="leverage()?.tone === 'success'" [class.loan-bad]="leverage()?.tone === 'danger'">
                {{ leverageRatio() }}×
              </span>
              <span class="hint">{{ leverage()?.label }} · entrada {{ money(data.terms.down_payment) }}</span>
            </div>
          }
          @if (data.schedule?.remaining_interest; as remaining) {
            <div class="loan-tile"><span class="label">Intereses por pagar</span><span class="figure privacy-sensitive">{{ money(remaining) }}</span></div>
          }
        </div>
      </section>
    </div>
  `,
  styles: `
    .lo-top { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 16px; align-items: stretch; }
    @media (max-width: 1100px) { .lo-top { grid-template-columns: minmax(0, 1fr); } }
    .lo-debt { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
    .lo-ring { flex-shrink: 0; display: grid; place-items: center; width: 128px; height: 128px; border-radius: 50%;
      background: conic-gradient(var(--color-success) var(--repaid), var(--color-container-inset) 0); }
    .lo-ring > div { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 104px; height: 104px;
      border-radius: 50%; background-color: var(--color-container); text-align: center; font-size: 11px; color: var(--text-secondary); }
    .lo-ring strong { font-size: 20px; font-weight: var(--font-weight-medium); color: var(--text-primary); }
    .lo-paid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; padding-top: 16px; border-top: 1px solid var(--divider); }
    .stack { gap: 8px; }
  `,
})
export class LoanOverview {
  readonly loan = input.required<LoanDetail>();
  /** Bumped by the page after each reload, so the chart follows. */
  readonly version = input(0);
  protected readonly money = loanMoney;
  protected readonly percent = loanPercent;
  protected readonly months = monthsLabel;
  protected readonly date = shortDate;
  protected readonly repaid = computed(() => Math.round((this.loan().summary.repaid_ratio ?? 0) * 100));
  protected readonly rateType = computed(() => {
    const type = this.loan().terms.rate_type;
    return type ? (RATE_TYPES[type] ?? type) : '—';
  });
  protected readonly leverageRatio = computed(() =>
    Number(this.loan().terms.leverage_ratio ?? 0).toLocaleString('es-ES', { maximumFractionDigits: 1 }),
  );
  protected readonly leverage = computed(() => LEVERAGE[this.loan().terms.leverage_band ?? ''] ?? null);

  protected optionalDate(value: string | null): string {
    return value ? shortDate(value) : '—';
  }

  protected positive(value: string | null): boolean {
    return Number(value ?? 0) > 0;
  }

  protected share(ratio: number): string {
    return `${Math.round(ratio * 100)} %`;
  }
}
