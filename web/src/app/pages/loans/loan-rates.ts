import { Component, computed, inject, input, output, signal } from '@angular/core';
import { parseDate, shortDate } from '../../core/format';
import {
  type LoanBonus,
  type LoanDetail,
  type LoanPeriod,
  type LoanRevision,
  Loans,
  REVISION_STATUS,
  indexName,
  loanAmount,
  loanMoney,
  loanPercent,
  monthLabel,
  pointsDelta,
  rateComposition,
} from '../../core/loans';
import { Icon } from '../../shared/icon';
import { ConfirmDialog } from '../settings/confirm-dialog';
import { Feedback } from '../settings/shared';
import { type ChartSeries, LoanChart } from './loan-chart';
import { INDEX_SOURCES, LoanBonusDialog, LoanIndexDialog, LoanPeriodDialog, LoanRevisionDialog, latestIndexValues } from './loan-rate-forms';

const STATUS_TONE: Record<string, string> = { projected: 'neutral', pending: 'warning', calculated: 'info', confirmed: 'success' };

/** Years ahead of today the chart projects: the forecast is flat, so further out adds nothing but squashes the history. */
export const FORECAST_YEARS = 5;

function addYears(date: string, years: number): string {
  return `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;
}

/**
 * Index history, the flat forecast projections use, and the loan's own rate
 * (recorded revisions solid, projected ones dashed), up to FORECAST_YEARS
 * ahead; exported for tests.
 */
export function indexSeries(loan: LoanDetail): ChartSeries[] {
  const index = loan.rate.index;
  const maturity = loan.terms.maturity_date;
  const horizon = maturity && maturity < addYears(loan.as_of, FORECAST_YEARS) ? maturity : addYears(loan.as_of, FORECAST_YEARS);
  const forecast = loan.rate.forecast.filter((revision) => revision.effective_on <= horizon);
  const series: ChartSeries[] = [];
  if (index?.history.length) {
    series.push({ label: `${indexName(index.key, index.name)} publicado`, tone: 'primary', points: index.history.map((row) => ({ date: row.month, value: Number(row.value) })) });
    const latest = index.latest;
    if (latest && horizon > latest.month) {
      series.push({
        label: 'Previsión (último valor constante)',
        tone: 'primary',
        dashed: true,
        points: [{ date: latest.month, value: Number(latest.value) }, { date: horizon, value: Number(latest.value) }],
      });
    }
  }
  const known = loan.rate.revisions.filter((revision) => revision.status !== 'projected');
  const lastKnown = known.at(-1);
  if (lastKnown) {
    // Held until the first projected revision (or today), so it reads on any date up to there.
    const until = forecast[0]?.effective_on ?? (loan.as_of > lastKnown.effective_on ? loan.as_of : null);
    series.push({
      label: 'Tipo del préstamo',
      tone: 'accent',
      step: true,
      points: [
        ...known.map((revision) => ({ date: revision.effective_on, value: Number(revision.rate) })),
        ...(until ? [{ date: until, value: Number(lastKnown.rate) }] : []),
      ],
    });
  }
  if (forecast.length) {
    const first = forecast[0];
    const tail = forecast.at(-1)!;
    series.push({
      label: 'Tipo previsto',
      tone: 'accent',
      step: true,
      dashed: true,
      points: [
        ...(lastKnown ? [{ date: first.effective_on, value: Number(lastKnown.rate) }] : []),
        ...forecast.map((revision) => ({ date: revision.effective_on, value: Number(revision.rate) })),
        ...(horizon > tail.effective_on ? [{ date: horizon, value: Number(tail.rate) }] : []),
      ],
    });
  }
  return series;
}

/**
 * The recorded rate changes of a loan without periods, oldest first, each with
 * its move from the rate before and whether it is the one in force. Exported
 * for tests.
 */
export function rateChangeRows(loan: LoanDetail): { effective_date: string; rate: string; delta: number | null; current: boolean }[] {
  const changes = loan.terms.rate_changes;
  const inForce = changes.filter((change) => change.effective_date <= loan.as_of).at(-1);
  let previous = loan.terms.interest_rate;
  return changes.map((change) => {
    const delta = previous === null ? null : Number(change.rate) - Number(previous);
    previous = change.rate;
    return { ...change, delta, current: change === inForce };
  });
}

/**
 * Classic Interest rate tab: the rate in force, the next revision, Euribor
 * history and forecast, revisions, periods, bonuses and index values, with
 * their forms for a user who may change the loan.
 */
@Component({
  selector: 'relay-loan-rates',
  imports: [Icon, LoanChart, ConfirmDialog, LoanPeriodDialog, LoanBonusDialog, LoanRevisionDialog, LoanIndexDialog],
  template: `
    @let data = loan();
    @if (feedback.notice(); as notice) {
      <p class="alert alert--ok rt-notice" role="status"><relay-icon name="check" />{{ notice }}</p>
    }
    @if (feedback.error(); as message) {
      <p class="alert alert--error rt-notice" role="alert"><relay-icon name="triangle-alert" />{{ message }}</p>
    }
    @if (!data.rate.structured) {
      <div class="loan-section">
        <section class="card">
          <header class="card-header"><h2><relay-icon name="percent" />Tipo de interés</h2><span class="figure">{{ percent(data.rate.current_rate) }}</span></header>
          <p class="muted">
            Este préstamo no tiene tramos de tipo: usa un tipo {{ data.summary.rate_type === 'fixed' ? 'fijo' : 'con los cambios registrados' }}.
            Describe cómo se forma el tipo (un tramo fijo, un índice más un diferencial, bonificaciones) y Relay lo revisará en cada fecha,
            mantendrá intactas las revisiones pasadas y estimará la próxima cuota.
          </p>
          @if (data.can_edit) {
            @if (data.terms.maturity_date) {
              <button type="button" class="button button--primary rt-action" (click)="periodEdit.set('new')"><relay-icon name="plus" />Añadir tramo</button>
            } @else {
              <p class="alert alert--info"><relay-icon name="info" />Indica primero la fecha de inicio y el plazo del préstamo (Editar condiciones).</p>
            }
          }
        </section>

        @if (data.terms.rate_changes.length) {
          <section class="card">
            <header class="card-header"><h2><relay-icon name="clock" />Cambios de tipo</h2>
              <span class="muted small">Cada tipo se aplica desde su fecha hasta el siguiente</span></header>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Desde</th><th>Tipo</th><th>Variación</th><th>Estado</th></tr></thead>
                <tbody>
                  @for (change of rateChanges(); track change.effective_date) {
                    <tr [class.past]="change.effective_date > data.as_of">
                      <td>{{ date(change.effective_date) }}</td>
                      <td>{{ percent(change.rate) }}</td>
                      <td [class.loan-bad]="(change.delta ?? 0) > 0" [class.loan-good]="(change.delta ?? 0) < 0">{{ change.delta === null ? '—' : points(change.delta) }}</td>
                      <td><span class="loan-tag" [attr.data-tone]="change.current ? 'success' : null">{{ change.current ? 'Vigente' : change.effective_date > data.as_of ? 'Futuro' : 'Anterior' }}</span></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <p class="muted small">Antes del primer cambio se aplica el tipo inicial del contrato ({{ percent(data.terms.interest_rate) }}). Se editan en las condiciones del préstamo.</p>
          </section>
        }
      </div>
    } @else {
      <div class="loan-section">
        @if (!data.rate.exact_interest) {
          <p class="alert alert--info"><relay-icon name="info" />Los intereses no se registran con devengo diario: la deuda puede diferir unos céntimos de la del banco.</p>
        }
        @if (data.rate.index_gap) {
          <p class="alert alert--error"><relay-icon name="triangle-alert" />Falta el valor del índice para la revisión del {{ date(data.rate.index_gap) }}: desde ahí no se pueden calcular los intereses.</p>
        }

        <div class="grid-2">
          <section class="card">
            <div class="card-header">
              <div><p class="label">Tipo actual</p><p class="hero-value">{{ percent(data.rate.current?.rate ?? data.rate.current_rate) }}</p></div>
              @if (data.rate.current; as current) {
                <span class="loan-tag" [attr.data-tone]="current.rate_kind === 'variable' ? 'info' : null">{{ current.rate_kind === 'variable' ? 'Variable' : 'Fijo' }}</span>
              }
            </div>
            @if (data.rate.current; as current) {
              <div class="rt-parts" [attr.aria-label]="composition(current)">
                @for (part of parts(current); track part.label) {
                  @if (part.sign) { <span class="rt-sign" aria-hidden="true">{{ part.sign }}</span> }
                  <div class="loan-tile"><span class="label">{{ part.label }}</span><span class="figure">{{ part.value }}</span></div>
                }
              </div>
            }
            <div class="loan-row rt-foot"><dt>Cuota actual</dt><dd class="privacy-sensitive">{{ money(data.summary.payment) }}</dd></div>
          </section>

          <section class="card">
            <div class="card-header">
              <div>
                <p class="label">Próxima revisión</p>
                <p class="hero-value">{{ data.rate.next_revision ? date(data.rate.next_revision.effective_on) : 'Ninguna' }}</p>
              </div>
              @if (data.rate.next_revision; as next) {
                <span class="badge"><relay-icon name="calendar" /> {{ daysLeft(next.effective_on) }}</span>
              }
            </div>
            @if (data.rate.next_revision; as next) {
              <div class="loan-grid rt-next">
                <div class="loan-tile">
                  <span class="label">Tipo estimado</span>
                  <span class="figure">{{ percent(next.rate) }}</span>
                  @if (rateDelta(); as delta) {
                    <span class="hint" [class.loan-bad]="delta > 0" [class.loan-good]="delta < 0">{{ points(delta) }}</span>
                  }
                </div>
                <div class="loan-tile">
                  <span class="label">{{ next.new_payment_date ? 'Cuota desde ' + date(next.new_payment_date) : 'Nueva cuota' }}</span>
                  <span class="figure privacy-sensitive">{{ money(next.new_payment) }}</span>
                  @if (paymentDelta(); as delta) {
                    <span class="hint privacy-sensitive" [class.loan-bad]="delta > 0" [class.loan-good]="delta < 0">{{ signed(delta) }} al mes</span>
                  }
                </div>
              </div>
              <p class="muted small">{{ composition(next) }} = {{ percent(next.rate) }}.
                {{ next.rate_kind === 'variable' ? 'Estimación con el último índice publicado; se fija con el del mes anterior a la revisión.' : 'Tipo fijo del contrato con las bonificaciones activas hoy.' }}</p>
            }
          </section>
        </div>

        @if (data.rate.index; as index) {
          <section class="card">
            <header class="card-header">
              <h2><relay-icon name="chart-line" />{{ indexLabel(index.key, index.name) }}: histórico y previsión</h2>
              <span class="muted small">{{ index.auto_import ? 'Se descarga automáticamente del BCE' : 'Descarga automática desactivada' }}</span>
            </header>
            @if (index.latest; as latest) {
              <div class="loan-grid">
                <div class="loan-tile"><span class="label">Último publicado · {{ month(latest.month) }}</span><span class="figure">{{ percent(latest.value) }}</span></div>
                @if (yearChange(); as change) {
                  <div class="loan-tile"><span class="label">Hace un año</span><span class="figure">{{ percent(change.value) }}</span>
                    <span class="hint" [class.loan-bad]="change.delta > 0" [class.loan-good]="change.delta < 0">{{ points(change.delta) }}</span></div>
                }
                <div class="loan-tile"><span class="label">Previsión usada</span><span class="figure">{{ percent(latest.value) }}</span><span class="hint">Constante hasta el final</span></div>
                @if (data.rate.forecast.length) {
                  <div class="loan-tile"><span class="label">Revisiones por delante</span><span class="figure">{{ data.rate.forecast.length }}</span></div>
                }
              </div>
            } @else {
              <p class="muted">Aún no hay valores del índice guardados.</p>
            }
            <relay-loan-chart [series]="indexChart()" [format]="percent" [today]="data.as_of" label="Euríbor publicado, previsión y tipo del préstamo"
              empty="Aún no hay valores del índice para dibujar el histórico." />
            @if (latestValues().length || data.can_edit_index) {
              <div class="rt-subhead">
                <h3>Últimos valores</h3>
                @if (data.can_edit_index) {
                  <button type="button" class="button button--secondary button--small" (click)="indexOpen.set(true)"><relay-icon name="plus" />Añadir valor</button>
                }
              </div>
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th>Mes</th><th>Valor</th><th>Origen</th></tr></thead>
                  <tbody>
                    @for (row of latestValues(); track row.month) {
                      <tr><td>{{ month(row.month) }}</td><td>{{ percent(row.value) }}</td><td class="muted">{{ source(row.source) }}</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </section>
        }

        @if (data.rate.forecast.length) {
          <section class="card">
            <header class="card-header"><h2><relay-icon name="calendar-clock" />Revisiones previstas</h2>
              <span class="muted small">Con el último índice constante y las bonificaciones activas hoy</span></header>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Fecha</th><th>Índice</th><th>Cálculo</th><th>Tipo</th><th>Cuota siguiente</th></tr></thead>
                <tbody>
                  @for (revision of forecastRows(); track revision.effective_on) {
                    <tr>
                      <td>{{ date(revision.effective_on) }}</td>
                      <td class="loan-left">{{ revision.index_value ? percent(revision.index_value) + ' (' + month(revision.index_month) + ')' : '—' }}</td>
                      <td class="loan-left muted">{{ composition(revision) }}</td>
                      <td>{{ percent(revision.rate) }}</td>
                      <td class="privacy-sensitive">{{ paymentAfter(revision.effective_on) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (!allForecast() && data.rate.forecast.length > 5) {
              <button type="button" class="button button--secondary" (click)="allForecast.set(true)">Ver las {{ data.rate.forecast.length }} revisiones</button>
            }
          </section>
        }

        <section class="card">
          <header class="card-header rt-head"><h2><relay-icon name="clock" />Revisiones</h2>
            @if (data.can_edit) {
              <div class="rt-tools">
                <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="review(false)">
                  <relay-icon name="refresh-cw" />Revisar ahora</button>
                <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="recalculating.set(true)">
                  <relay-icon name="rotate-ccw" />Recalcular no confirmadas</button>
              </div>
            }</header>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Fecha</th><th>Cálculo</th><th>Tipo</th><th>Estado</th>@if (data.can_edit) { <th aria-label="Acciones"></th> }</tr></thead>
              <tbody>
                @for (revision of history(); track revision.effective_on) {
                  <tr>
                    <td>{{ date(revision.effective_on) }}</td>
                    <td class="loan-left muted">{{ composition(revision) }}</td>
                    <td>{{ percent(revision.rate) }}</td>
                    <td><span class="loan-tag" [attr.data-tone]="tone(revision.status)">{{ status(revision.status) }}</span></td>
                    @if (data.can_edit) {
                      <td>@if (revision.id) { <button type="button" class="link" (click)="revisionEdit.set(revision)">{{ revision.status === 'confirmed' ? 'Corregir' : 'Confirmar' }}</button> }</td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <p class="muted small">Confirma cada revisión con la carta del banco: una revisión confirmada no vuelve a recalcularse.</p>
        </section>

        <div class="grid-2">
          <section class="card">
            <header class="card-header"><h2><relay-icon name="layers" />Tramos</h2>
              @if (data.can_edit) { <button type="button" class="button button--secondary button--small" (click)="periodEdit.set('new')"><relay-icon name="plus" />Añadir tramo</button> }</header>
            <dl class="stack">
              @for (period of data.rate.periods; track period.id) {
                <div class="rt-period">
                  <dt><span class="loan-tag" [attr.data-tone]="period.rate_kind === 'variable' ? 'info' : null">{{ period.rate_kind === 'variable' ? 'Variable' : 'Fijo' }}</span>
                    desde {{ date(period.starts_on) }}
                    @if (data.can_edit) { <button type="button" class="link rt-edit" (click)="periodEdit.set(period)">Editar</button> }</dt>
                  <dd class="muted small">
                    {{ period.rate_kind === 'fixed' ? percent(period.base_rate) + ' fijo' : indexLabel(period.reference_index, period.reference_index_name) + ' + ' + percent(period.spread) }}
                    · revisión cada {{ period.review_interval_months }} meses
                    @if (period.floor_rate && period.floor_rate !== '0.0') { · suelo {{ percent(period.floor_rate) }} }
                    @if (!period.applies_bonuses) { · sin bonificaciones }
                    @if (period.lender_name) { · {{ period.lender_name }} }
                  </dd>
                </div>
              }
            </dl>
          </section>

          <section class="card">
            <header class="card-header"><h2><relay-icon name="badge-check" />Bonificaciones</h2>
              @if (data.can_edit) { <button type="button" class="button button--secondary button--small" (click)="bonusEdit.set('new')"><relay-icon name="plus" />Añadir</button> }</header>
            @if (data.rate.bonuses.length) {
              <p class="muted small">Ahorro de un año sobre la deuda actual ({{ money(data.rate.bonus_balance) }}).</p>
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th>Producto</th><th>Puntos</th><th>Ahorro</th><th>Coste</th><th>Neto</th>@if (data.can_edit) { <th aria-label="Acciones"></th> }</tr></thead>
                  <tbody>
                    @for (bonus of data.rate.bonuses; track bonus.id) {
                      <tr [class.past]="!bonus.active">
                        <td><span class="loan-dot" [class.loan-dot--principal]="bonus.active"></span>{{ bonus.name }}</td>
                        <td class="loan-left">{{ percent(bonus.points) }}</td>
                        <td class="privacy-sensitive">{{ money(bonus.annual_saving) }}</td>
                        <td class="privacy-sensitive">{{ money(bonus.annual_cost) }}</td>
                        <td class="privacy-sensitive" [class.loan-good]="isPositive(bonus.annual_net)" [class.loan-bad]="isNegative(bonus.annual_net)">{{ money(bonus.annual_net) }}</td>
                        @if (data.can_edit) { <td><button type="button" class="link" (click)="bonusEdit.set(bonus)">Editar</button></td> }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <p class="muted">Sin bonificaciones.</p>
            }
          </section>
        </div>
      </div>
    }

    @if (periodEdit(); as editing) {
      <relay-loan-period-dialog animate.leave="motion-dialog-leave" [loan]="data" [period]="editing === 'new' ? null : editing" (saved)="done('Tramo guardado', periodEdit)" (closed)="periodEdit.set(null)" />
    }
    @if (bonusEdit(); as editing) {
      <relay-loan-bonus-dialog animate.leave="motion-dialog-leave" [loan]="data" [bonus]="editing === 'new' ? null : editing" (saved)="done('Bonificación guardada', bonusEdit)" (closed)="bonusEdit.set(null)" />
    }
    @if (revisionEdit(); as revision) {
      <relay-loan-revision-dialog animate.leave="motion-dialog-leave" [loan]="data" [revision]="revision" (saved)="done('Revisión actualizada', revisionEdit)" (closed)="revisionEdit.set(null)" />
    }
    @if (indexOpen()) {
      <relay-loan-index-dialog animate.leave="motion-dialog-leave" [loan]="data" (saved)="done('Valor del índice guardado', indexOpen)" (closed)="indexOpen.set(null)" />
    }
    @if (recalculating()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Recalcular las revisiones no confirmadas?" action="Recalcular" [busy]="feedback.busy()"
        body="Las revisiones calculadas se eliminan y se vuelven a registrar con los tramos, bonificaciones y valores del índice actuales. Las confirmadas no cambian."
        (confirmed)="review(true)" (cancelled)="recalculating.set(false)" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    .rt-notice { margin: 0; }
    .rt-action { align-self: flex-start; }
    .rt-head { flex-wrap: wrap; gap: 8px; }
    .rt-tools { display: flex; flex-wrap: wrap; gap: 8px; }
    .rt-subhead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .rt-subhead h3 { font-size: 14px; font-weight: var(--font-weight-medium); }
    .rt-edit { margin-left: 6px; font-size: 13px; }
    .rt-parts { display: flex; flex-wrap: wrap; align-items: stretch; gap: 8px; }
    .rt-sign { align-self: center; font-weight: var(--font-weight-medium); color: var(--text-secondary); }
    .rt-foot { padding-top: 16px; border-top: 1px solid var(--divider); }
    .rt-next { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .rt-period { display: flex; flex-direction: column; gap: 4px; font-size: 14px; }
    .card-header h2 .icon { width: 16px; height: 16px; color: var(--text-secondary); }
    .badge .icon { width: 12px; height: 12px; vertical-align: -2px; }
    .stack { gap: 12px; }
  `,
})
export class LoanRates {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  /** A write went through: the page reloads the loan. */
  readonly changed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly periodEdit = signal<LoanPeriod | 'new' | null>(null);
  protected readonly bonusEdit = signal<LoanBonus | 'new' | null>(null);
  protected readonly revisionEdit = signal<LoanRevision | null>(null);
  protected readonly indexOpen = signal<true | null>(null);
  protected readonly recalculating = signal(false);
  protected readonly latestValues = computed(() => latestIndexValues(this.loan()));
  protected readonly rateChanges = computed(() => rateChangeRows(this.loan()));
  protected readonly allForecast = signal(false);
  protected readonly money = loanMoney;
  protected readonly percent = loanPercent;
  protected readonly points = pointsDelta;
  protected readonly date = shortDate;
  protected readonly month = monthLabel;
  protected readonly composition = rateComposition;
  protected readonly indexLabel = indexName;
  protected readonly indexChart = computed(() => indexSeries(this.loan()));
  protected readonly history = computed(() => [...this.loan().rate.revisions].reverse());
  protected readonly forecastRows = computed(() => (this.allForecast() ? this.loan().rate.forecast : this.loan().rate.forecast.slice(0, 5)));

  protected readonly rateDelta = computed(() => {
    const { current, next_revision: next } = this.loan().rate;
    if (!current || !next) return null;
    const delta = Number(next.rate) - Number(current.rate);
    return Math.abs(delta) < 0.0005 ? null : delta;
  });

  protected readonly paymentDelta = computed(() => {
    const next = this.loan().rate.next_revision?.new_payment;
    const now = this.loan().summary.payment;
    if (!next || !now) return null;
    const delta = Number(next.amount) - Number(now.amount);
    return Math.abs(delta) < 0.005 ? null : delta;
  });

  /** The index a year before the latest value. */
  protected readonly yearChange = computed(() => {
    const index = this.loan().rate.index;
    const latest = index?.latest;
    if (!index || !latest) return null;
    const [year, month] = latest.month.split('-');
    const before = index.history.find((row) => row.month === `${Number(year) - 1}-${month}-01`);
    return before ? { value: before.value, delta: Number(latest.value) - Number(before.value) } : null;
  });

  protected source(value: string): string {
    return INDEX_SOURCES[value] ?? value;
  }

  /** A dialog saved: close it, say so and reload the loan. */
  protected done(message: string, dialog: { set(value: null): void }): void {
    dialog.set(null);
    this.feedback.flash(message);
    this.changed.emit();
  }

  protected async review(recalculate: boolean): Promise<void> {
    const ok = await this.feedback.run(recalculate ? 'Revisiones recalculadas' : 'Revisiones actualizadas', async () => {
      await this.loans.review(this.loan().account.id, recalculate);
    });
    this.recalculating.set(false);
    if (ok) this.changed.emit();
  }

  protected parts(revision: LoanRevision): { label: string; value: string; sign: string | null }[] {
    const parts =
      revision.rate_kind === 'variable'
        ? [
            { label: `${indexName(revision.reference_index, revision.reference_index_name)} · ${monthLabel(revision.index_month)}`, value: loanPercent(revision.index_value), sign: null },
            { label: 'Diferencial', value: loanPercent(revision.spread), sign: '+' },
          ]
        : [{ label: 'Tipo fijo', value: loanPercent(revision.base_rate), sign: null }];
    if (Number(revision.bonus_points) > 0) parts.push({ label: 'Bonificaciones', value: loanPercent(revision.bonus_points), sign: '−' });
    return parts;
  }

  protected daysLeft(value: string): string {
    const days = Math.round((parseDate(value).getTime() - parseDate(this.loan().as_of).getTime()) / 86_400_000);
    return days === 1 ? 'mañana' : `en ${days} días`;
  }

  protected signed(delta: number): string {
    return `${delta > 0 ? '+' : '−'}${loanAmount(Math.abs(delta), this.loan().summary.currency)}`;
  }

  /** First instalment after a revision, from the projected schedule. */
  protected paymentAfter(date: string): string {
    const schedule = this.loan().schedule;
    const payment = schedule?.payments.find((row) => row.date > date);
    return payment ? loanAmount(payment.payment, schedule!.currency) : '—';
  }

  protected status(value: string): string {
    return REVISION_STATUS[value] ?? value;
  }

  protected tone(value: string): string | null {
    const tone = STATUS_TONE[value];
    return tone === 'neutral' ? null : tone;
  }

  protected isPositive(value: { amount: string } | null): boolean {
    return !!value && Number(value.amount) > 0;
  }

  protected isNegative(value: { amount: string } | null): boolean {
    return !!value && Number(value.amount) < 0;
  }
}
