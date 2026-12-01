import { Component, computed, input, output } from '@angular/core';
import { formatMoney, minorUnits, shortDate } from '../../core/format';
import { HISTORY_RANGES, type HistoryRange, type HouseholdOverview } from '../../core/household';
import { toCents } from '../../core/planning';
import { type BalancePoint, BalanceChart, trimLeadingFlat } from '../../shared/balance-chart';
import { Icon } from '../../shared/icon';
import { TabIndicator } from '../../shared/tab-indicator';

function money(value: string, currency: string, sign = false): string {
  return formatMoney(toCents(value, minorUnits(currency)), currency, { sign });
}

/** Classic households/_portfolio: the members' combined net worth and its evolution over the chosen period. */
@Component({
  selector: 'relay-household-portfolio',
  imports: [BalanceChart, Icon, TabIndicator],
  styles: `
    .chart-card { padding-bottom: 16px; }
    .chart-card > .muted { padding: 0 16px; }
    .skeleton-hero { width: 12rem; height: 36px; }
    .chart-body { transition: opacity 150ms ease; }
    .chart-body .chart-skeleton { margin: 0 16px 16px; }
    .chart-body[data-loading='true'] { opacity: 0.55; }
  `,
  template: `
    <section class="card chart-card" aria-labelledby="household-wealth">
      <div class="chart-card-top">
        <div>
          <h2 id="household-wealth" class="chart-title">Patrimonio conjunto</h2>
          @if (overview(); as data) {
            @if (data.portfolio; as portfolio) {
              <p class="chart-value privacy-sensitive">{{ money(portfolio.net, data.currency) }}</p>
              @if (trend(); as change) {
                <p class="trend" [attr.data-tone]="change.tone">
                  <span class="privacy-sensitive">{{ change.value }}</span>
                  <span class="trend-percent">(<relay-icon [name]="change.icon" />{{ change.percent }})</span>
                  <span class="muted">{{ caption() }}</span>
                </p>
              }
            } @else {
              <p class="muted small">{{ data.wealth_accounts ? missingRates : 'No hay cuentas incluidas en el patrimonio del hogar.' }}</p>
            }
          } @else {
            <p class="skeleton skeleton-hero"></p>
          }
        </div>
        @if (overview()?.wealth_accounts) {
          <div class="segmented segmented--small" role="radiogroup" aria-label="Periodo del gráfico" relayTabIndicator>
            @for (option of ranges; track option.value) {
              <button type="button" role="radio" [class.active]="range() === option.value" [attr.aria-checked]="range() === option.value"
                (click)="rangeChange.emit(option.value)">{{ option.label }}</button>
            }
          </div>
        }
      </div>

      @if (overview(); as data) {
        @if (data.history) {
          <div class="chart-body" [attr.data-loading]="loading()" [attr.aria-busy]="loading()">
            <relay-balance-chart [points]="points()" [currency]="data.currency" [tone]="trend()?.tone ?? 'neutral'" />
          </div>
        } @else if (data.wealth_accounts) {
          <p class="muted small">Faltan saldos históricos o tipos de cambio para mostrar la gráfica.</p>
        }
      } @else {
        <div class="chart-body"><p class="skeleton chart-skeleton"></p></div>
      }
      <p class="muted small">Activos menos deudas de los integrantes, sin hipotecas. Cada cuenta compartida se cuenta una vez.</p>
    </section>
  `,
})
export class HouseholdPortfolio {
  readonly overview = input.required<HouseholdOverview | null>();
  /** The chart's period; the page reloads the history when it changes. */
  readonly range = input<HistoryRange>('1y');
  /** True while the history of a newly picked period is on its way. */
  readonly loading = input(false);
  readonly rangeChange = output<HistoryRange>();
  protected readonly ranges = HISTORY_RANGES;
  protected readonly missingRates = 'Faltan tipos de cambio para parte de estos datos.';
  protected readonly money = money;
  protected readonly date = shortDate;
  /** «último año», or «desde el 3 mar 2021» for all time (the first recorded balance). */
  protected readonly caption = computed(() => {
    const range = this.range();
    const first = this.points()[0]?.date;
    if (range === 'all' && first) return `desde el ${shortDate(first)}`;
    return HISTORY_RANGES.find((option) => option.value === range)?.caption ?? '';
  });

  protected readonly points = computed<BalancePoint[]>(() => {
    const data = this.overview();
    const units = minorUnits(data?.currency ?? 'EUR');
    const points = (data?.history?.points ?? []).map((point) => ({ date: point.date, cents: toCents(point.value, units) }));
    // All time starts where the accounts started moving, not at an early opening date.
    return this.range() === 'all' ? trimLeadingFlat(points) : points;
  });

  protected readonly trend = computed(() => {
    const data = this.overview();
    const trend = data?.history?.trend;
    if (!data || !trend) return null;
    const change = Number(trend.value);
    const favourable = trend.favorable_direction === 'down' ? change < 0 : change > 0;
    return {
      tone: change === 0 ? ('neutral' as const) : favourable ? ('positive' as const) : ('negative' as const),
      value: money(trend.value, data.currency, true),
      icon: change === 0 ? 'minus' : change > 0 ? 'arrow-up' : 'arrow-down',
      percent:
        trend.percent === null
          ? '—'
          : `${Math.abs(trend.percent).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`,
    };
  });
}

/** Classic households/_member_summary: what each member put in and took out since the first movement. */
@Component({
  selector: 'relay-household-lifetime',
  styles: `
    h2 { font-size: 16px; font-weight: var(--font-weight-medium); }
    .table td:last-child, .table th:last-child { text-align: right; }
    .owed { color: var(--color-warning); }
    .skeleton-table { height: 120px; }
  `,
  template: `
    <section class="card">
      <header>
        <h2>Aportaciones y retiradas por persona</h2>
        <p class="muted small">Desde el primer movimiento registrado hasta hoy.</p>
      </header>
      @if (loading()) {
        <p class="skeleton skeleton-table"></p>
      } @else if (lifetime(); as data) {
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr><th scope="col">Integrante</th><th scope="col">Aportado</th><th scope="col">Retiradas y compensaciones</th><th scope="col">Fondo común</th></tr>
            </thead>
            <tbody>
              @for (member of data.members; track member.user_id) {
                <tr>
                  <th scope="row">{{ member.name }}</th>
                  <td class="privacy-sensitive">{{ money(member.contributed, data.currency) }}</td>
                  <td class="privacy-sensitive">{{ money(member.withdrawn, data.currency) }}</td>
                  <td>
                    @if (Number(member.shortfall) > 0) {
                      <span class="owed privacy-sensitive">Faltan {{ money(member.shortfall, data.currency) }} por aportar</span>
                    } @else {
                      Al día
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <p class="muted small">Faltan tipos de cambio para parte de estos datos.</p>
      }
    </section>
  `,
})
export class HouseholdLifetime {
  readonly lifetime = input.required<HouseholdOverview['lifetime']>();
  readonly loading = input(false);
  protected readonly Number = Number;
  protected readonly money = money;
}
