import { Component, computed, input, signal } from '@angular/core';
import { formatMoney, minorUnits, shortDate } from '../../core/format';
import { type LoanDetail, type LoanPayment, loanAmount, loanMoney, loanPercent } from '../../core/loans';
import { type ChartSeries, LoanChart } from './loan-chart';
import { TabIndicator } from '../../shared/tab-indicator';

export interface ScheduleYear {
  year: number;
  count: number;
  payment: number;
  principal: number;
  interest: number;
  prepayment: number;
  endingBalance: number;
  past: boolean;
}

/** Instalments grouped by calendar year; exported for tests. */
export function scheduleYears(payments: readonly LoanPayment[]): ScheduleYear[] {
  const years = new Map<number, ScheduleYear>();
  for (const payment of payments) {
    const year = Number(payment.date.slice(0, 4));
    const row = years.get(year) ?? { year, count: 0, payment: 0, principal: 0, interest: 0, prepayment: 0, endingBalance: 0, past: true };
    row.count += 1;
    row.payment += Number(payment.payment);
    row.principal += Number(payment.principal);
    row.interest += Number(payment.interest);
    row.prepayment += Number(payment.prepayment);
    row.endingBalance = Number(payment.ending_balance);
    row.past &&= payment.past;
    years.set(year, row);
  }
  return [...years.values()];
}

/** Instalment over time: paid ones solid, projected ones dashed, plus the interest inside each; exported for tests. */
export function instalmentSeries(payments: readonly LoanPayment[]): ChartSeries[] {
  const point = (payment: LoanPayment) => ({ date: payment.date, value: Number(payment.payment) });
  const past = payments.filter((payment) => payment.past);
  const ahead = payments.filter((payment) => !payment.past);
  const series: ChartSeries[] = [];
  if (past.length) series.push({ label: 'Cuota pagada', tone: 'primary', step: true, points: past.map(point) });
  if (ahead.length) {
    const bridge = past.length ? [point(past.at(-1)!)] : [];
    series.push({ label: 'Cuota prevista', tone: 'primary', step: true, dashed: true, points: [...bridge, ...ahead.map(point)] });
  }
  series.push({
    label: 'Intereses',
    tone: 'warning',
    points: payments.map((payment) => ({ date: payment.date, value: Number(payment.interest) })),
  });
  return series;
}

/** Classic Schedule tab: progress, totals, instalment evolution and the amortization table. */
@Component({
  selector: 'relay-loan-schedule',
  imports: [LoanChart, TabIndicator],
  template: `
    @let data = loan();
    @if (data.schedule; as schedule) {
      <div class="loan-section">
        <div class="ls-top">
          <section class="card ls-progress">
            <div class="ls-ring" [style.--done]="progress() + '%'" aria-hidden="true"><span>{{ progress() }} %</span></div>
            <div>
              <p class="label">Cuotas pagadas</p>
              <p class="figure">{{ paidCount() }} de {{ schedule.payments.length }}</p>
              @if (next(); as payment) {
                <p class="muted small privacy-sensitive">Próxima: {{ date(payment.date) }} · {{ amount(payment.payment) }}</p>
              }
            </div>
          </section>
          <div class="loan-grid ls-totals">
            <div class="loan-tile"><span class="label">{{ schedule.re_amortising ? 'Cuota inicial' : 'Cuota mensual' }}</span><span class="figure privacy-sensitive">{{ money(schedule.opening_payment) }}</span></div>
            <div class="loan-tile"><span class="label">Intereses totales</span><span class="figure privacy-sensitive">{{ money(schedule.total_interest) }}</span></div>
            <div class="loan-tile"><span class="label">Coste total</span><span class="figure privacy-sensitive">{{ money(schedule.total_paid) }}</span></div>
            <div class="loan-tile">
              <span class="label">Fin previsto</span>
              <span class="figure">{{ payoff() }}</span>
              @if (schedule.projection.months_saved) {
                <span class="hint">{{ schedule.projection.months_saved }} meses antes · ahorro {{ money(schedule.projection.interest_saved) }}</span>
              }
            </div>
          </div>
        </div>

        <section class="card">
          <header class="card-header">
            <h2>Evolución de la cuota</h2>
            <span class="muted small">{{ data.rate.structured ? 'Las cuotas futuras usan el último Euríbor publicado' : 'Según el cuadro del contrato' }}</span>
          </header>
          <relay-loan-chart [series]="series()" [format]="chartMoney" [today]="data.as_of" [floorZero]="true" label="Evolución de la cuota y sus intereses" />
        </section>

        <section class="card">
          <header class="card-header">
            <h2>Cuadro de amortización</h2>
            <div class="segmented segmented--small" role="radiogroup" aria-label="Agrupación" relayTabIndicator>
              <button type="button" role="radio" [class.active]="view() === 'monthly'" [attr.aria-checked]="view() === 'monthly'" (click)="view.set('monthly')">Mensual</button>
              <button type="button" role="radio" [class.active]="view() === 'yearly'" [attr.aria-checked]="view() === 'yearly'" (click)="view.set('yearly')">Anual</button>
            </div>
          </header>
          <p class="muted small">
            Desde {{ data.terms.origination_date ? date(data.terms.origination_date) : 'el inicio' }}.
            @if (data.rate.structured) {
              Las revisiones futuras se calculan con el último índice publicado; el cuadro cambia al publicarse cada valor.
            }
          </p>
          <div class="table-wrap">
            @if (view() === 'monthly') {
              <table class="table">
                <thead>
                  <tr><th>Nº</th><th>Fecha</th><th>Tipo</th><th>Cuota</th><th>Capital</th><th>Intereses</th>
                    @if (hasPrepayments()) { <th>Amort. anticipada</th> }
                    <th>Pendiente</th></tr>
                </thead>
                <tbody>
                  @for (payment of visible(); track payment.number) {
                    <tr [class.past]="payment.past" [class.loan-next]="payment === next()">
                      <td>{{ payment.number }}</td>
                      <td>{{ date(payment.date) }}</td>
                      <td>{{ percent(payment.rate) }}</td>
                      <td class="privacy-sensitive">{{ amount(payment.payment) }}</td>
                      <td class="privacy-sensitive">{{ amount(payment.principal) }}</td>
                      <td class="privacy-sensitive">{{ amount(payment.interest) }}</td>
                      @if (hasPrepayments()) { <td class="privacy-sensitive">{{ positive(payment.prepayment) ? amount(payment.prepayment) : '' }}</td> }
                      <td class="privacy-sensitive">{{ amount(payment.ending_balance) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <table class="table">
                <thead><tr><th>Año</th><th>Cuotas</th><th>Pagado</th><th>Capital</th><th>Intereses</th>
                  @if (hasPrepayments()) { <th>Amort. anticipada</th> }
                  <th>Pendiente al cierre</th></tr></thead>
                <tbody>
                  @for (row of years(); track row.year) {
                    <tr [class.past]="row.past">
                      <td>{{ row.year }}</td>
                      <td class="loan-left">{{ row.count }}</td>
                      <td class="privacy-sensitive">{{ amount(row.payment) }}</td>
                      <td class="privacy-sensitive">{{ amount(row.principal) }}</td>
                      <td class="privacy-sensitive">{{ amount(row.interest) }}</td>
                      @if (hasPrepayments()) { <td class="privacy-sensitive">{{ row.prepayment > 0 ? amount(row.prepayment) : '' }}</td> }
                      <td class="privacy-sensitive">{{ amount(row.endingBalance) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            }
          </div>
          @if (view() === 'monthly' && !showAll() && schedule.payments.length > visible().length) {
            <button type="button" class="button button--secondary" (click)="showAll.set(true)">Ver las {{ schedule.payments.length }} cuotas</button>
          }
        </section>
      </div>
    } @else {
      <section class="card empty-state">
        <h2>Sin cuadro de amortización</h2>
        <p class="muted">Faltan el capital, el tipo o el plazo del préstamo para calcularlo.</p>
      </section>
    }
  `,
  styles: `
    .ls-top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 16px; }
    @media (max-width: 1100px) { .ls-top { grid-template-columns: minmax(0, 1fr); } }
    .ls-progress { flex-direction: row; align-items: center; }
    .ls-ring { flex-shrink: 0; display: grid; place-items: center; width: 80px; height: 80px; border-radius: 50%;
      background: conic-gradient(var(--color-success) var(--done), var(--color-container-inset) 0); }
    .ls-ring span { display: grid; place-items: center; width: 64px; height: 64px; border-radius: 50%; font-size: 14px;
      font-weight: var(--font-weight-medium); background-color: var(--color-container); }
    .ls-totals { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  `,
})
export class LoanSchedule {
  readonly loan = input.required<LoanDetail>();
  protected readonly view = signal<'monthly' | 'yearly'>('monthly');
  protected readonly showAll = signal(false);
  protected readonly money = loanMoney;
  protected readonly percent = loanPercent;
  protected readonly date = shortDate;
  private readonly payments = computed(() => this.loan().schedule?.payments ?? []);
  private readonly currency = computed(() => this.loan().schedule?.currency ?? this.loan().summary.currency);
  protected readonly paidCount = computed(() => this.payments().filter((payment) => payment.past).length);
  protected readonly progress = computed(() => (this.payments().length ? Math.round((this.paidCount() / this.payments().length) * 100) : 0));
  protected readonly next = computed(() => this.payments().find((payment) => !payment.past) ?? null);
  protected readonly hasPrepayments = computed(() => this.payments().some((payment) => Number(payment.prepayment) > 0));
  protected readonly series = computed(() => instalmentSeries(this.payments()));
  protected readonly years = computed(() => scheduleYears(this.payments()));
  protected readonly chartMoney = (value: number) => formatMoney(Math.round(value * minorUnits(this.currency())), this.currency());

  /** A year around today unless the whole schedule was requested. */
  protected readonly visible = computed(() => {
    const payments = this.payments();
    if (this.showAll()) return payments;
    const next = payments.findIndex((payment) => !payment.past);
    const start = Math.max(0, (next === -1 ? payments.length : next) - 3);
    return payments.slice(start, start + 15);
  });

  protected readonly payoff = computed(() => {
    const schedule = this.loan().schedule;
    if (!schedule) return '—';
    if (schedule.projected_payoff_date) return shortDate(schedule.projected_payoff_date);
    return schedule.projection.applicable ? 'La cuota no lo amortiza' : '—';
  });

  protected amount(value: string | number): string {
    return loanAmount(value, this.currency());
  }

  protected positive(value: string): boolean {
    return Number(value) > 0;
  }
}
