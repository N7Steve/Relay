import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AgendaApi, type Forecast, HORIZONS, SCENARIOS, endingBalances } from '../../core/agenda';
import { errorMessage } from '../../core/api';
import { Finance } from '../../core/finance';
import { formatMoney, minorUnits, shortDate } from '../../core/format';
import { toCents } from '../../core/planning';
import { ForecastChart } from '../../shared/agenda-forecast-chart';
import { Icon } from '../../shared/icon';
import { TabIndicator } from '../../shared/tab-indicator';

interface Metric {
  label: string;
  value: string;
  tone?: 'positive' | 'negative';
  hint?: string;
}

type Money = { amount: string; currency: string };

const WEALTH_NOTES = [
  {
    title: 'Crecimiento mensual previsto',
    text: 'Crecimiento mensual medio del patrimonio en el escenario normal. Combina Agenda, flujo residual, reserva irregular y rentabilidad compuesta de las inversiones.',
  },
  {
    title: 'Flujo residual mensual esperado',
    text: 'Flujo económico mensual robusto no explicado por Agenda ni por mercado. Usa hasta 18 meses completos con decay mensual 0,92 y excluye transferencias internas, eventos excepcionales y la reserva irregular.',
  },
  {
    title: 'Rentabilidad esperada de inversiones',
    text: 'Rentabilidad logarítmica mensual robusta de hasta 36 meses. Las aportaciones y retiradas no son rentabilidad.',
  },
  {
    title: 'Reserva irregular mensual',
    text: 'Suma firmada de los movimientos irregulares recurrentes de los últimos 12 meses, dividida entre los meses completos observables.',
  },
  {
    title: 'Variación mensual programada',
    text: 'Efecto mensual neto de Agenda sobre el patrimonio: suma ingresos y resta gastos; las transferencias entre activos propios son neutras.',
  },
  {
    title: 'Escenarios',
    text: 'Los ingresos y gastos de Agenda se aplican en sus fechas exactas y se retiran de la tendencia histórica. La incertidumbre de cashflow crece linealmente y la de mercado con la raíz cuadrada del tiempo.',
  },
];

const ACCOUNT_NOTES = [
  {
    title: 'Ahorro mensual previsto',
    text: 'Saldo final previsto en el escenario normal menos el saldo actual, dividido entre los meses seleccionados. Combina Agenda con la tendencia no programada.',
  },
  {
    title: 'Tendencia mensual no programada',
    text: 'Efecto mensual medio de las transacciones que no explica Agenda. Usa hasta 12 meses completos, da más peso a los recientes y limita los valores atípicos.',
  },
  {
    title: 'Variación mensual programada',
    text: 'Efecto mensual neto de Agenda sobre esta cuenta: suma ingresos y resta gastos; las transferencias restan en el origen y suman en el destino.',
  },
  {
    title: 'Escenarios',
    text: 'Los movimientos de Agenda son la fuente de verdad y se aplican en sus fechas exactas. Los importes estimados aprenden su dispersión tras cuatro confirmaciones; antes usan un 15 %.',
  },
];

/** Agenda › Previsiones: balance or wealth projection with the classic breakdown. */
@Component({
  selector: 'relay-agenda-forecast',
  imports: [FormsModule, Icon, ForecastChart, TabIndicator],
  template: `
    <div class="toolbar-row">
      <label class="form-field target">
        <span class="form-field__label">Objetivo de la previsión</span>
        <select class="form-field__input" [ngModel]="target()" (ngModelChange)="target.set($event)">
          <option value="wealth">Patrimonio</option>
          @for (account of cashAccounts(); track account.id) {
            <option [value]="account.id">{{ account.name }}</option>
          }
        </select>
      </label>
      <div class="segmented segmented--small" role="radiogroup" aria-label="Horizonte de la previsión" relayTabIndicator>
        @for (option of horizons; track option.months) {
          <button type="button" role="radio" [class.active]="horizon() === option.months" [attr.aria-checked]="horizon() === option.months"
            (click)="horizon.set(option.months)">{{ option.label }}</button>
        }
      </div>
      @if (wealth()) {
        <label class="toggle include">
          <input type="checkbox" [checked]="includeAgenda()" (change)="includeAgenda.set($any($event.target).checked)" />
          <span><strong>Incluir Agenda</strong></span>
        </label>
      }
    </div>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert"><relay-icon name="circle-alert" />{{ message }}</p>
    }
    @if (forecast(); as data) {
      @if (data.history_months < 3) {
        <p class="alert alert--info" role="status">
          <relay-icon name="info" />
          {{ data.history_months === 1 ? 'Sólo hay un mes completo' : 'Sólo hay ' + data.history_months + ' meses completos' }}
          de historial aprovechable. La previsión se apoyará principalmente en Agenda.
        </p>
      }
    }

    <section class="card hero">
      <div class="top">
        <div class="lead">
          <p class="label">{{ wealth() ? 'Patrimonio previsto' : 'Saldo previsto' }} · escenario normal</p>
          @if (forecast(); as data) {
            <p class="hero-value privacy-sensitive">{{ decimal(endings()?.normal ?? 0, data.current_balance.currency) }}</p>
            <p class="delta">
              <span class="privacy-sensitive" [class.amount--income]="delta() > 0" [class.amount--debt]="delta() < 0">
                {{ decimal(delta(), data.current_balance.currency, true) }}
              </span>
              <span class="muted">respecto a hoy · a {{ short(data.end_date) }}</span>
            </p>
          } @else {
            <p class="hero-value skeleton sk-hero">&nbsp;</p>
            <p class="skeleton sk-line">&nbsp;</p>
          }
        </div>
        <dl class="scenarios" aria-label="Escenarios de previsión">
          @for (scenario of scenarios; track scenario.key) {
            <div class="scenario" [attr.data-scenario]="scenario.key">
              <dt>{{ scenario.label }}</dt>
              @if (forecast(); as data) {
                <dd class="privacy-sensitive">{{ decimal(endings()?.[scenario.key] ?? 0, data.current_balance.currency) }}</dd>
              } @else {
                <dd class="skeleton sk-short">&nbsp;</dd>
              }
            </div>
          }
        </dl>
      </div>
      @if (forecast(); as data) {
        <relay-forecast-chart [points]="data.chart.points" [currency]="data.current_balance.currency" [label]="chartLabel()" />
      } @else {
        <p class="skeleton sk-chart">&nbsp;</p>
      }
    </section>

    <div class="metrics">
      @for (metric of metrics(); track metric.label) {
        <section class="card stat">
          <p class="label">{{ metric.label }}</p>
          @if (forecast()) {
            <p class="value privacy-sensitive" [class.amount--income]="metric.tone === 'positive'" [class.amount--debt]="metric.tone === 'negative'">
              {{ metric.value }}
            </p>
          } @else {
            <p class="value skeleton sk-figure">&nbsp;</p>
          }
          @if (metric.hint) {
            <p class="muted small">{{ metric.hint }}</p>
          }
        </section>
      }
    </div>

    <details class="card method">
      <summary><relay-icon name="info" />Cómo se calcula esta previsión<relay-icon name="chevron-down" class="caret" /></summary>
      <dl>
        @for (item of notes(); track item.title) {
          <div>
            <dt>{{ item.title }}</dt>
            <dd>{{ item.text }}</dd>
          </div>
        }
      </dl>
      @if (forecast()?.ignored_one_time_count; as ignored) {
        <p class="muted small">
          {{ ignored === 1 ? 'Se ha ignorado un movimiento puntual histórico.' : 'Se han ignorado ' + ignored + ' movimientos puntuales históricos.' }}
        </p>
      }
    </details>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    .toolbar-row { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; }
    .target { flex: 0 1 300px; min-width: 220px; }
    .include { align-self: center; }
    .hero { gap: 20px; padding: 20px; }
    .top { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 20px; }
    .lead { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .delta { display: flex; flex-wrap: wrap; gap: 6px; font-size: 13px; font-weight: var(--font-weight-medium); }
    .scenarios { display: flex; gap: 10px; margin: 0; }
    .scenario { display: flex; flex-direction: column; gap: 4px; min-width: 112px; padding: 10px 14px; border-radius: 10px; background-color: var(--color-surface-inset); }
    .scenario dt { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-secondary); }
    .scenario dt::before { content: ''; width: 12px; height: 2px; background-color: var(--color-blue-500); }
    .scenario:not([data-scenario='normal']) dt::before { opacity: 0.6; background: linear-gradient(90deg, var(--color-blue-500) 50%, transparent 50%) 0 0 / 6px 2px; }
    .scenario[data-scenario='normal'] { background-color: color-mix(in oklab, var(--color-blue-500) 10%, transparent); }
    .scenario dd { margin: 0; font-size: 15px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 16px; }
    .value { font-size: 20px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
    .method { gap: 12px; }
    .method summary { display: flex; align-items: center; gap: 8px; font-weight: var(--font-weight-medium); cursor: pointer; list-style: none; }
    .method summary::-webkit-details-marker { display: none; }
    .method summary .icon { width: 16px; height: 16px; color: var(--text-secondary); }
    .caret { margin-left: auto; transition: transform 150ms ease; }
    .method[open] .caret { transform: rotate(180deg); }
    .method dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 32px; margin: 0; }
    .method dt { font-size: 14px; font-weight: var(--font-weight-medium); }
    .method dd { margin: 4px 0 0; font-size: 13px; line-height: 1.5; color: var(--text-secondary); }
    .sk-hero { width: 11rem; height: 34px; }
    .sk-line { width: 14rem; height: 20px; }
    .sk-short { width: 6rem; height: 20px; }
    .sk-figure { width: 8rem; height: 26px; }
    .sk-chart { height: 290px; }
    @media (max-width: 1100px) { .method dl { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 760px) {
      .scenarios { width: 100%; }
      .scenario { flex: 1; min-width: 0; }
    }
  `,
})
export class AgendaForecast {
  private readonly api = inject(AgendaApi);
  private readonly finance = inject(Finance);
  protected readonly horizons = HORIZONS;
  protected readonly scenarios = SCENARIOS;

  protected readonly target = signal<string>('wealth');
  protected readonly horizon = signal(12);
  protected readonly includeAgenda = signal(true);
  protected readonly forecast = signal<Forecast | null>(null);
  protected readonly error = signal<string | null>(null);
  /** Whether the server sends the breakdown, so loading tiles match what follows. */
  private readonly detailed = signal(true);

  protected readonly wealth = computed(() => this.target() === 'wealth');
  protected readonly cashAccounts = computed(() =>
    (this.finance.accounts() ?? []).filter(
      (account) => account.classification === 'asset' && /depository/i.test(account.account_type ?? '') && account.status !== 'disabled',
    ),
  );
  protected readonly endings = computed(() => {
    const data = this.forecast();
    return data ? endingBalances(data) : null;
  });
  protected readonly delta = computed(() => {
    const data = this.forecast();
    const normal = this.endings()?.normal;
    return data && normal !== undefined ? normal - Number(data.current_balance.amount) : 0;
  });
  protected readonly chartLabel = computed(() => {
    const name = this.finance.allAccounts().find((account) => account.id === this.target())?.name ?? '';
    return this.wealth()
      ? 'Previsión de patrimonio: escenarios pesimista, normal y optimista'
      : `Previsión de saldo de ${name}: escenarios pesimista, normal y optimista`;
  });
  protected readonly notes = computed(() => (this.wealth() ? WEALTH_NOTES : ACCOUNT_NOTES));
  protected readonly metrics = computed<Metric[]>(() => {
    const wealth = this.wealth();
    const data = this.forecast();
    const metrics: Metric[] = [
      { label: wealth ? 'Patrimonio actual' : 'Saldo actual', value: this.money(data?.current_balance) },
      {
        label: wealth ? 'Crecimiento mensual previsto' : 'Ahorro mensual previsto',
        value: this.money(data?.projected_monthly_savings, true),
        tone: this.tone(data?.projected_monthly_savings),
        hint: data ? `${data.scheduled_event_count} movimientos de Agenda · ${data.history_months} meses de historial` : undefined,
      },
    ];
    // The breakdown comes from newer servers; while loading, keep the tiles the last answer had.
    if (!(data ? !!data.historical_monthly_savings : this.detailed())) return metrics;
    metrics.push(
      {
        label: wealth ? 'Flujo residual mensual esperado' : 'Tendencia mensual no programada',
        value: this.money(data?.historical_monthly_savings, true),
        tone: this.tone(data?.historical_monthly_savings),
      },
      {
        label: 'Variación mensual programada',
        value: this.money(data?.scheduled_monthly_change, true),
        tone: this.tone(data?.scheduled_monthly_change),
      },
    );
    if (!wealth) return metrics;
    const rate = data?.expected_investment_return;
    const equivalent = data?.expected_investment_return_equivalent;
    metrics.push(
      { label: 'Reserva irregular mensual', value: this.money(data?.irregular_reserve, true), tone: this.tone(data?.irregular_reserve) },
      {
        label: 'Rentabilidad esperada de inversiones',
        value: rate === null ? 'Sin historial suficiente' : rate === undefined ? '—' : this.percent(rate),
        hint:
          rate === null
            ? 'Todavía no hay ningún mes válido con valor invertido y capital expuesto.'
            : equivalent
              ? `Aproximadamente ${this.money(equivalent)} sobre el capital invertido actual`
              : undefined,
      },
    );
    return metrics;
  });

  constructor() {
    effect(() => {
      const target = this.target();
      const horizon = this.horizon();
      const include = this.includeAgenda();
      untracked(() => void this.load(target, horizon, include));
    });
  }

  protected short(date: string): string {
    return shortDate(date);
  }

  protected decimal(amount: number, currency: string, sign = false): string {
    return formatMoney(Math.round(amount * minorUnits(currency)), currency, { sign });
  }

  private money(value: Money | null | undefined, sign = false): string {
    return value ? formatMoney(toCents(value.amount, minorUnits(value.currency)), value.currency, { sign }) : '—';
  }

  private tone(value: Money | null | undefined): Metric['tone'] {
    const amount = Number(value?.amount ?? 0);
    return amount > 0 ? 'positive' : amount < 0 ? 'negative' : undefined;
  }

  private percent(rate: string): string {
    return new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(Number(rate));
  }

  private request = 0;

  private async load(target: string, horizon: number, includeAgenda: boolean): Promise<void> {
    const request = ++this.request;
    this.forecast.set(null);
    this.error.set(null);
    try {
      const data = target === 'wealth' ? await this.api.wealthForecast(horizon, includeAgenda) : await this.api.accountForecast(target, horizon);
      if (request !== this.request) return;
      this.detailed.set(!!data.historical_monthly_savings);
      this.forecast.set(data);
    } catch (err) {
      if (request === this.request) this.error.set(errorMessage(err));
    }
  }
}
