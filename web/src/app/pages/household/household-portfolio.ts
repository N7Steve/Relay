import { Component, computed, input } from '@angular/core';
import { formatMoney, minorUnits, shortDate } from '../../core/format';
import type { HouseholdOverview } from '../../core/household';
import { toCents } from '../../core/planning';
import { type BalancePoint, BalanceChart } from '../../shared/balance-chart';
import { Icon } from '../../shared/icon';

function money(value: string, currency: string, sign = false): string {
  return formatMoney(toCents(value, minorUnits(currency)), currency, { sign });
}

/** Classic households/_portfolio: the members' combined wealth and its last year. */
@Component({
  selector: 'relay-household-portfolio',
  imports: [BalanceChart, Icon],
  styles: `
    .top { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 16px; }
    h2 { font-size: 16px; font-weight: var(--font-weight-medium); }
    .totals { display: flex; flex-wrap: wrap; gap: 20px; font-size: 14px; }
    .totals dt { color: var(--text-secondary); }
    .totals dd { font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; }
    .history { font-size: 14px; font-weight: var(--font-weight-medium); color: var(--text-secondary); }
    .skeleton-hero { width: 12rem; height: 36px; }
  `,
  template: `
    <section class="card">
      <div class="top">
        <div>
          <h2>Patrimonio conjunto</h2>
          @if (overview(); as data) {
            @if (data.portfolio; as portfolio) {
              <p class="hero-value privacy-sensitive">{{ money(portfolio.net, data.currency) }}</p>
            } @else {
              <p class="muted small">{{ data.wealth_accounts ? missingRates : 'No hay cuentas incluidas en el patrimonio del hogar.' }}</p>
            }
          } @else {
            <p class="skeleton skeleton-hero"></p>
          }
        </div>
        @if (overview()?.portfolio; as portfolio) {
          <dl class="totals">
            <div><dt>Activos del hogar</dt><dd class="privacy-sensitive">{{ money(portfolio.assets, overview()!.currency) }}</dd></div>
            <div><dt>Deudas del hogar</dt><dd class="privacy-sensitive">{{ money(portfolio.liabilities, overview()!.currency) }}</dd></div>
          </dl>
        }
      </div>

      @if (overview(); as data) {
        @if (data.history; as history) {
          <p class="history">Evolución del último año</p>
          @if (trend(); as change) {
            <p class="trend" [attr.data-tone]="change.tone">
              <span class="privacy-sensitive">{{ change.value }}</span>
              <span class="trend-percent">(<relay-icon [name]="change.icon" />{{ change.percent }})</span>
              <span class="muted">desde el {{ date(history.start_date) }}</span>
            </p>
          }
          <relay-balance-chart [points]="points()" [currency]="data.currency" [tone]="trend()?.tone ?? 'neutral'" />
        } @else if (data.wealth_accounts) {
          <p class="muted small">Faltan saldos históricos o tipos de cambio para mostrar la gráfica.</p>
        }
      } @else {
        <p class="skeleton chart-skeleton"></p>
      }
      <p class="muted small">Suma de activos menos deudas de los integrantes, sin hipotecas. Cada cuenta compartida se cuenta una vez.</p>
    </section>
  `,
})
export class HouseholdPortfolio {
  readonly overview = input.required<HouseholdOverview | null>();
  protected readonly missingRates = 'Faltan tipos de cambio para parte de estos datos.';
  protected readonly money = money;
  protected readonly date = shortDate;

  protected readonly points = computed<BalancePoint[]>(() => {
    const data = this.overview();
    const units = minorUnits(data?.currency ?? 'EUR');
    return (data?.history?.points ?? []).map((point) => ({ date: point.date, cents: toCents(point.value, units) }));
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
