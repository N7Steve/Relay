import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api, errorMessage } from '../core/api';
import { type Account, Finance } from '../core/finance';
import { formatMoney, isoDate, minorUnits, shortDate } from '../core/format';
import { type Holding, type InvestmentReport, Phase3 } from '../core/phase3';
import { type MoneyAmount, toCents } from '../core/planning';
import { storedSignal } from '../core/prefs';
import { AccountLogo } from '../shared/account-logo';
import { type BalancePoint, BalanceChart } from '../shared/balance-chart';
import { Icon } from '../shared/icon';
import { sparklinePath } from '../shared/sparkline';
import { TabIndicator } from '../shared/tab-indicator';
import { TransactionDrawer } from '../shared/transaction-drawer';
import { AccountsApi, type PortfolioPerformance } from './accounts/api';
import { INVESTMENT_TAX_TREATMENTS } from './accounts/options';
import { type AllocationSlice, PortfolioAllocation, PortfolioEvolutionChart, PortfolioFlowsChart } from './investments/charts';
import {
  type DatedCents,
  type PortfolioHistory,
  downsample,
  evolution,
  fromDate,
  monthlyFlows,
  periodRate,
  simpleRate,
} from './investments/model';
import { PortfolioValueDialog } from './investments/value-dialog';

type Range = '6m' | '1y' | 'all';

const RANGES: { value: Range; label: string; months: number; period: string }[] = [
  { value: '6m', label: '6 meses', months: 6, period: 'en 6 meses' },
  { value: '1y', label: '1 año', months: 12, period: 'en 12 meses' },
  { value: 'all', label: 'Todo', months: 24, period: 'desde el inicio' },
];

const PALETTE = ['var(--color-violet-500)', 'var(--color-blue-500)', 'var(--color-cyan-500)', 'var(--color-green-500)', 'var(--color-orange-500)', 'var(--color-pink-500)'];

interface BalancePage {
  balances: { date: string; balance_cents: number }[];
  pagination: { total_pages: number };
}

interface PortfolioData {
  id: string;
  performance: PortfolioPerformance;
  history: PortfolioHistory;
}

/** A managed portfolio as its card shows it. */
interface PortfolioCard {
  id: string;
  account: Account | undefined;
  name: string;
  detail: string;
  currency: string;
  color: string;
  value: number;
  invested: number;
  profit: number;
  rate: number | null;
  periodProfit: number;
  spark: string;
  writable: boolean;
}

type Drawer = { mode: 'contribute' | 'withdraw'; id: string } | null;

/**
 * Inversiones around how Relay tracks roboadvisors: each managed portfolio's value is declared
 * from time to time and money goes in and out by transfers, so the page shows what was put in,
 * what it is worth and what the market added, with the actions to keep it up to date. Traded
 * positions, when there are any, follow below.
 */
@Component({
  selector: 'relay-investments',
  imports: [
    RouterLink,
    AccountLogo,
    BalanceChart,
    Icon,
    TabIndicator,
    TransactionDrawer,
    PortfolioAllocation,
    PortfolioEvolutionChart,
    PortfolioFlowsChart,
    PortfolioValueDialog,
  ],
  styles: `
    .inv-hero { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 2fr); gap: 24px; align-items: center; }
    @media (max-width: 860px) { .inv-hero { grid-template-columns: 1fr; } }
    .inv-hero .trend { margin-top: 2px; }
    .inv-kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 560px) { .inv-kpis { grid-template-columns: 1fr; } }
    .inv-kpi { display: flex; flex-direction: column; gap: 4px; padding: 14px; border-radius: 12px; background-color: var(--color-surface-inset); }
    .inv-kpi small { font-size: 12px; color: var(--text-subdued); }
    .inv-kpi .figure { font-size: 20px; }
    .inv-legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--text-secondary); }
    .inv-legend span { display: inline-flex; align-items: center; gap: 6px; }
    .inv-legend i { display: inline-block; width: 14px; height: 0; border-top: 2.5px solid var(--color-violet-500); }
    .inv-legend i.dashed { border-top: 1.5px dashed var(--text-subdued); }
    .inv-widgets { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    @media (max-width: 860px) { .inv-widgets { grid-template-columns: 1fr; } }
    .inv-widget { gap: 14px; }
    .inv-widget h2, .inv-section-title { font-size: 15px; font-weight: var(--font-weight-medium); }
    .inv-widget-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
    .inv-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr)); gap: 16px; }
    .inv-card { gap: 14px; border-top: 3px solid var(--tone); }
    .inv-card-head { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .inv-card-head a { display: flex; flex-direction: column; min-width: 0; color: inherit; }
    .inv-card-head strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .inv-card-head small { font-size: 12px; color: var(--text-subdued); }
    .inv-card-value { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
    .inv-card-value .hero-value { font-size: 26px; }
    .inv-spark { width: 45%; max-width: 160px; height: 44px; color: var(--tone); }
    .inv-spark svg { width: 100%; height: 100%; overflow: visible; }
    .inv-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 0; }
    .inv-facts div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .inv-facts dt { font-size: 12px; color: var(--text-subdued); }
    .inv-facts dd { margin: 0; font-size: 14px; font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; }
    .inv-facts dd small { display: block; font-size: 12px; font-weight: normal; }
    .inv-progress { height: 6px; border-radius: 999px; overflow: hidden; background-color: var(--color-surface-inset); }
    .inv-progress span { display: block; height: 100%; border-radius: inherit; background-color: var(--tone); }
    .inv-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .inv-actions .button { flex: 1; justify-content: center; }
    .inv-skeleton { height: 220px; }
  `,
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Roboadvisors y carteras</p>
        <h1>Inversiones</h1>
      </div>
      <div class="segmented segmented--small" role="radiogroup" aria-label="Periodo" relayTabIndicator>
        @for (option of ranges; track option.value) {
          <button type="button" role="radio" [attr.aria-checked]="range() === option.value" [class.active]="range() === option.value"
            (click)="range.set(option.value)">{{ option.label }}</button>
        }
      </div>
    </header>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }
    @if (notice(); as message) {
      <p class="alert alert--ok" role="status"><relay-icon name="circle-check" />{{ message }}</p>
    }

    @if (portfolios() === null) {
      <p class="skeleton inv-skeleton">&nbsp;</p>
      <p class="skeleton chart-skeleton">&nbsp;</p>
    } @else if (portfolios()!.length) {
      <section class="card inv-hero">
        <div>
          <p class="label">Valor de tus carteras</p>
          <p class="hero-value privacy-sensitive">{{ money(totals().value) }}</p>
          <p class="trend" [attr.data-tone]="tone(totals().periodProfit)">
            <span class="privacy-sensitive">{{ money(totals().periodProfit, true) }}</span>
            @if (totals().periodRate !== null) {
              <span class="trend-percent"><relay-icon [name]="totals().periodProfit >= 0 ? 'trending-up' : 'trending-down'" />{{ percent(totals().periodRate) }}</span>
            }
            <span class="muted">{{ rangeInfo().period }}</span>
          </p>
        </div>
        <div class="inv-kpis">
          <div class="inv-kpi">
            <span class="label">Capital aportado</span>
            <span class="figure privacy-sensitive">{{ money(totals().invested) }}</span>
            <small>Aportaciones menos retiradas</small>
          </div>
          <div class="inv-kpi">
            <span class="label">Ganancia total</span>
            <span class="figure privacy-sensitive" [class.figure--positive]="totals().profit > 0" [class.figure--debt]="totals().profit < 0">
              {{ money(totals().profit, true) }}
            </span>
            <small>{{ totals().rate === null ? 'Sin capital aportado' : percent(totals().rate, true) + ' sobre lo aportado' }}</small>
          </div>
          <div class="inv-kpi">
            <span class="label">Aportado {{ rangeInfo().period }}</span>
            <span class="figure privacy-sensitive">{{ money(totals().periodFlows, true) }}</span>
            <small>{{ lastUpdate() ? 'Último valor: ' + lastUpdate() : 'Actualiza el valor para medir la rentabilidad' }}</small>
          </div>
        </div>
      </section>

      <section class="card chart-card">
        <div class="chart-card-top">
          <div>
            <p class="chart-title">Evolución</p>
            @if (chartView() === 'value') {
              <div class="inv-legend"><span><i></i>Valor</span><span><i class="dashed"></i>Capital aportado</span></div>
            } @else {
              <p class="muted small">Lo que ha añadido el mercado, sin contar aportaciones ni retiradas.</p>
            }
          </div>
          <div class="segmented segmented--small" role="radiogroup" aria-label="Vista del gráfico" relayTabIndicator>
            <button type="button" role="radio" [class.active]="chartView() === 'value'" [attr.aria-checked]="chartView() === 'value'"
              (click)="chartView.set('value')">Valor</button>
            <button type="button" role="radio" [class.active]="chartView() === 'profit'" [attr.aria-checked]="chartView() === 'profit'"
              (click)="chartView.set('profit')">Rentabilidad</button>
          </div>
        </div>
        @if (chartView() === 'value') {
          <relay-portfolio-evolution [points]="chartPoints()" [currency]="currency()" />
        } @else {
          <relay-balance-chart [points]="profitPoints()" [currency]="currency()" [signed]="true" [tone]="tone(totals().periodProfit)"
            label="Rentabilidad acumulada del periodo" />
        }
      </section>

      <div class="inv-widgets">
        <section class="card inv-widget">
          <div class="inv-widget-head">
            <h2>Aportaciones mensuales</h2>
            <span class="muted small">Netas de retiradas</span>
          </div>
          <relay-portfolio-flows [flows]="flows()" [currency]="currency()" />
        </section>
        <section class="card inv-widget">
          <div class="inv-widget-head">
            <h2>Distribución</h2>
            <span class="muted small">Por cartera</span>
          </div>
          <relay-portfolio-allocation [slices]="slices()" [currency]="currency()" />
        </section>
      </div>

      <h2 class="inv-section-title">Tus carteras</h2>
      <div class="inv-grid">
        @for (card of cards(); track card.id) {
          <section class="card inv-card" [style.--tone]="card.color">
            <header class="inv-card-head">
              @if (card.account; as account) {
                <relay-account-logo [account]="account" size="md" />
              }
              <a [routerLink]="['/accounts', card.id]">
                <strong>{{ card.name }}</strong>
                <small>{{ card.detail }}</small>
              </a>
            </header>
            <div class="inv-card-value">
              <p class="hero-value privacy-sensitive">{{ money(card.value, false, card.currency) }}</p>
              @if (card.spark) {
                <span class="inv-spark" aria-hidden="true">
                  <svg viewBox="0 0 160 44" preserveAspectRatio="none">
                    <path [attr.d]="card.spark" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
                  </svg>
                </span>
              }
            </div>
            <dl class="inv-facts">
              <div><dt>Aportado</dt><dd class="privacy-sensitive">{{ money(card.invested, false, card.currency) }}</dd></div>
              <div>
                <dt>Ganancia</dt>
                <dd [class.figure--positive]="card.profit > 0" [class.figure--debt]="card.profit < 0">
                  <span class="privacy-sensitive">{{ money(card.profit, true, card.currency) }}</span>
                  @if (card.rate !== null) {<small>{{ percent(card.rate, true) }}</small>}
                </dd>
              </div>
              <div>
                <dt>{{ range() === 'all' ? 'Desde el inicio' : 'En el periodo' }}</dt>
                <dd class="privacy-sensitive" [class.figure--positive]="card.periodProfit > 0" [class.figure--debt]="card.periodProfit < 0">
                  {{ money(card.periodProfit, true, card.currency) }}
                </dd>
              </div>
            </dl>
            <div class="inv-progress" role="img" [attr.aria-label]="'Capital aportado frente al valor: ' + share(card)">
              <span [style.width.%]="investedShare(card)"></span>
            </div>
            @if (card.writable) {
              <div class="inv-actions">
                <button type="button" class="button button--primary button--small" (click)="valuing.set(card.id)">
                  <relay-icon name="chart-line" />Actualizar valor
                </button>
                <button type="button" class="button button--secondary button--small" (click)="drawer.set({ mode: 'contribute', id: card.id })">
                  <relay-icon name="arrow-down-left" />Aportar
                </button>
                <button type="button" class="button button--secondary button--small" (click)="drawer.set({ mode: 'withdraw', id: card.id })">
                  <relay-icon name="arrow-up-right" />Retirar
                </button>
              </div>
            }
          </section>
        }
      </div>
    } @else {
      <section class="card empty-state">
        <span class="empty-icon"><relay-icon name="chart-line" /></span>
        <h2>Aún no tienes carteras gestionadas</h2>
        <p class="muted">Crea una cuenta de inversión con seguimiento gestionado para tu roboadvisor: anota su valor de vez en cuando y
          registra las aportaciones como transferencias. Relay separa lo que aportas de lo que gana la cartera.</p>
        <a class="button button--primary" routerLink="/accounts"><relay-icon name="plus" />Ir a Cuentas</a>
      </section>
    }

    @if (groups().length) {
      <section class="card card--flush">
        <header class="list-summary">
          <span>Otras posiciones</span>
          @if (report(); as data) {
            <span class="privacy-sensitive">{{ amount(data.holdings) }}</span>
          }
        </header>
        @for (group of groups(); track group.id) {
          <div class="day">
            <h3 class="day-header"><a class="link" [routerLink]="['/accounts', group.id]">{{ group.account }}</a></h3>
            @for (holding of group.holdings; track holding.id) {
              <a class="tx-row agenda-row" [routerLink]="['/accounts', group.id]" [attr.aria-label]="(holding.security.name || holding.security.ticker) + ' en ' + group.account">
                <span class="tx-icon" aria-hidden="true">{{ (holding.security.ticker || holding.security.name || '?').slice(0, 2) }}</span>
                <span class="tx-main">
                  <strong>{{ holding.security.name || holding.security.ticker }}</strong>
                  <small>
                    {{ holding.security.ticker }} · {{ qty(holding.qty) }} × {{ holding.price }}
                    @if (holding.avg_cost) {
                      · coste medio {{ holding.avg_cost }}
                    }
                  </small>
                </span>
                <span class="amount privacy-sensitive">{{ holding.amount }}</span>
              </a>
            }
          </div>
        }
      </section>
    }

    @if (valuingCard(); as card) {
      <relay-portfolio-value-dialog [accountId]="card.id" [name]="card.name" [currency]="card.currency" [current]="card.value"
        (saved)="afterChange('Valor actualizado. Relay ha recalculado la rentabilidad.')" (closed)="valuing.set(null)" />
    }
    @if (drawer(); as open) {
      <relay-transaction-drawer [transaction]="null" initialMode="transfer"
        [defaultAccountId]="open.mode === 'withdraw' ? open.id : fundingAccountId()"
        [defaultDestinationId]="open.mode === 'contribute' ? open.id : fundingAccountId()"
        (changed)="afterChange(open.mode === 'contribute' ? 'Aportación registrada.' : 'Retirada registrada.')" (closed)="drawer.set(null)" />
    }
  `,
})
export class InvestmentsPage {
  private readonly api = inject(Api);
  private readonly accountsApi = inject(AccountsApi);
  private readonly phase3 = inject(Phase3);
  private readonly finance = inject(Finance);
  protected readonly ranges = RANGES;
  protected readonly range = storedSignal<Range>('investments-range', '1y');
  protected readonly chartView = storedSignal<'value' | 'profit'>('investments-chart', 'value');
  protected readonly rangeInfo = computed(() => RANGES.find((option) => option.value === this.range()) ?? RANGES[1]);
  protected readonly report = signal<InvestmentReport | null>(null);
  protected readonly holdings = signal<Holding[] | null>(null);
  /** Managed portfolios with their history; null while loading. */
  protected readonly portfolios = signal<PortfolioData[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly valuing = signal<string | null>(null);
  protected readonly drawer = signal<Drawer>(null);
  private readonly today = isoDate(new Date());

  /** First day of the period shown; undefined for the whole history. */
  private readonly start = computed(() => {
    const months = this.range() === 'all' ? null : this.rangeInfo().months;
    if (!months) return undefined;
    const date = new Date();
    date.setMonth(date.getMonth() - months);
    return isoDate(date);
  });

  protected readonly currency = computed(() => this.report()?.currency ?? this.portfolios()?.[0]?.performance.currency ?? 'EUR');

  /** Portfolios in the report currency add up; another currency only shows in its own card. */
  private readonly joint = computed(() => (this.portfolios() ?? []).filter((portfolio) => portfolio.performance.currency === this.currency()));
  private readonly allPoints = computed(() => evolution(this.joint().map((portfolio) => portfolio.history)));
  private readonly periodPoints = computed(() => fromDate(this.allPoints(), this.start()));
  protected readonly chartPoints = computed(() => downsample(this.periodPoints(), 360));
  protected readonly profitPoints = computed<BalancePoint[]>(() => {
    const points = this.chartPoints();
    const base = points[0]?.profit ?? 0;
    return points.map((point) => ({ date: point.date, cents: point.profit - base }));
  });
  protected readonly flows = computed(() => monthlyFlows(this.allPoints(), this.rangeInfo().months, this.today));

  protected readonly totals = computed(() => {
    const portfolios = this.joint();
    const units = minorUnits(this.currency());
    const value = portfolios.reduce((sum, portfolio) => sum + this.currentValue(portfolio), 0);
    const profit = portfolios.reduce((sum, portfolio) => sum + toCents(portfolio.performance.profit_loss, units), 0);
    const invested = value - profit;
    const points = this.periodPoints();
    const first = points[0];
    const last = points.at(-1);
    return {
      value,
      invested,
      profit,
      rate: simpleRate(profit, invested),
      periodProfit: first && last ? last.profit - first.profit : 0,
      periodFlows: first && last ? last.invested - first.invested : 0,
      periodRate: periodRate(points),
    };
  });

  protected readonly cards = computed<PortfolioCard[]>(() =>
    (this.portfolios() ?? []).map((portfolio, index) => {
      const account = this.finance.allAccounts().find((item) => item.id === portfolio.id);
      const currency = portfolio.performance.currency;
      const value = this.currentValue(portfolio);
      const profit = toCents(portfolio.performance.profit_loss, minorUnits(currency));
      const points = fromDate(evolution([portfolio.history]), this.start());
      const tax = this.taxLabel(portfolio.id);
      return {
        id: portfolio.id,
        account,
        name: account?.name ?? this.managedName(portfolio.id),
        detail: [account?.institution_name, tax].filter(Boolean).join(' · ') || 'Cartera gestionada',
        currency,
        color: PALETTE[index % PALETTE.length],
        value,
        invested: value - profit,
        profit,
        rate: simpleRate(profit, value - profit),
        periodProfit: points.length ? points.at(-1)!.profit - points[0].profit : 0,
        spark: points.length > 1 ? sparklinePath(downsample(points, 60).map((point) => point.value), 160, 44) : '',
        writable: !!account?.capabilities.write,
      };
    }),
  );

  protected readonly slices = computed<AllocationSlice[]>(() =>
    this.cards()
      .filter((card) => card.currency === this.currency())
      .map((card) => ({ id: card.id, label: card.name, detail: card.detail, cents: card.value, color: card.color })),
  );

  protected readonly valuingCard = computed(() => this.cards().find((card) => card.id === this.valuing()) ?? null);

  /** The latest day a portfolio's value changed. */
  protected readonly lastUpdate = computed(() => {
    const dates = this.joint().map((portfolio) => {
      const values = portfolio.history.values;
      for (let index = values.length - 1; index > 0; index--) if (values[index].cents !== values[index - 1].cents) return values[index].date;
      return null;
    });
    const latest = dates.filter((date): date is string => !!date).sort().at(-1);
    return latest ? shortDate(latest) : null;
  });

  /** Where «Aportar» takes money from and «Retirar» sends it: the first current account the user may write to. */
  protected readonly fundingAccountId = computed(
    () =>
      this.finance.accounts()?.find((account) => account.account_type === 'depository' && !account.household && account.capabilities.write && account.status !== 'disabled')
        ?.id,
  );

  protected readonly groups = computed(() => {
    const groups = new Map<string, { id: string; account: string; holdings: Holding[] }>();
    for (const holding of this.holdings() ?? []) {
      const group = groups.get(holding.account.id) ?? { id: holding.account.id, account: holding.account.name, holdings: [] };
      group.holdings.push(holding);
      groups.set(holding.account.id, group);
    }
    return [...groups.values()];
  });

  /** Balances already fetched, per account and period start. */
  private readonly balanceCache = new Map<string, DatedCents[]>();
  private performanceCache = new Map<string, PortfolioPerformance>();
  private requested = 0;

  constructor() {
    void this.loadHoldings();
    effect(() => {
      const start = this.start();
      untracked(() => void this.load(start));
    });
  }

  protected money(cents: number, sign = false, currency = this.currency()): string {
    return formatMoney(cents, currency, { sign });
  }

  protected amount(value: MoneyAmount | null | undefined): string {
    return value ? formatMoney(toCents(value.amount, minorUnits(value.currency)), value.currency) : '—';
  }

  protected percent(rate: number | null, sign = false): string {
    if (rate === null) return '';
    const text = new Intl.NumberFormat('es-ES', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 2 }).format(rate);
    return sign && rate > 0 ? `+${text}` : text;
  }

  protected tone(cents: number): 'positive' | 'negative' | 'neutral' {
    return cents > 0 ? 'positive' : cents < 0 ? 'negative' : 'neutral';
  }

  protected investedShare(card: PortfolioCard): number {
    return card.value > 0 ? Math.min(100, Math.max(0, (card.invested / card.value) * 100)) : 0;
  }

  protected share(card: PortfolioCard): string {
    return `${Math.round(this.investedShare(card))} %`;
  }

  protected qty(value: string): string {
    return Number(value).toLocaleString('es-ES', { maximumFractionDigits: 6 });
  }

  /** After a new value, contribution or withdrawal: the figures come again from the server. */
  protected afterChange(message: string): void {
    this.valuing.set(null);
    this.drawer.set(null);
    this.notice.set(message);
    this.balanceCache.clear();
    this.performanceCache.clear();
    void this.finance.refresh();
    void this.load(this.start());
  }

  private currentValue(portfolio: PortfolioData): number {
    const account = this.finance.allAccounts().find((item) => item.id === portfolio.id);
    return account && account.currency === portfolio.performance.currency
      ? account.balance_cents
      : toCents(portfolio.performance.closing_value, minorUnits(portfolio.performance.currency));
  }

  private taxLabel(id: string): string | null {
    const value = this.report()?.managed_accounts?.find((item) => item.account_id === id)?.tax_treatment;
    return value ? (INVESTMENT_TAX_TREATMENTS.find((option) => option.value === value)?.label ?? null) : null;
  }

  private managedName(id: string): string {
    return this.report()?.managed_accounts?.find((item) => item.account_id === id)?.name ?? 'Cartera';
  }

  private async load(start: string | undefined): Promise<void> {
    const request = ++this.requested;
    this.error.set(null);
    try {
      const end = new Date();
      const report = await this.phase3.investmentReport(start ? new Date(start) : new Date(end.getFullYear() - 1, end.getMonth(), end.getDate()), end);
      if (request !== this.requested) return;
      this.report.set(report);
      // A month more than the period: the first month's contributions need the value before it.
      const fetchFrom = start ? isoDate(new Date(new Date(start).setMonth(new Date(start).getMonth() - 1))) : undefined;
      const ids = (report.managed_accounts ?? []).map((item) => item.account_id);
      const portfolios = await Promise.all(ids.map((id) => this.loadPortfolio(id, fetchFrom)));
      if (request === this.requested) this.portfolios.set(portfolios);
    } catch (err) {
      if (request === this.requested) {
        this.error.set(errorMessage(err));
        this.portfolios.set(this.portfolios() ?? []);
      }
    }
  }

  private async loadPortfolio(id: string, from: string | undefined): Promise<PortfolioData> {
    const [performance, values] = await Promise.all([this.lifetime(id), this.balances(id, from)]);
    const units = minorUnits(performance.currency);
    const profit = performance.series.map((point) => ({ date: point.date, cents: toCents(point.value, units) }));
    return { id, performance, history: { values, profit } };
  }

  /** Return since the portfolio's first day: its cumulative profit splits value into profit and capital. */
  private async lifetime(id: string): Promise<PortfolioPerformance> {
    const cached = this.performanceCache.get(id);
    if (cached) return cached;
    const result = await this.accountsApi.performance(id);
    this.performanceCache.set(id, result);
    return result;
  }

  private async balances(id: string, from: string | undefined): Promise<DatedCents[]> {
    const key = `${id}:${from ?? 'all'}`;
    const cached = this.balanceCache.get(key);
    if (cached) return cached;
    const points: DatedCents[] = [];
    for (let page = 1; page <= 40; page++) {
      const result = await this.api.get<BalancePage>('/balances', { account_id: id, start_date: from, page, per_page: 100 });
      for (const balance of result.balances) points.push({ date: balance.date, cents: balance.balance_cents });
      if (page >= result.pagination.total_pages) break;
    }
    points.sort((a, b) => a.date.localeCompare(b.date));
    this.balanceCache.set(key, points);
    return points;
  }

  private async loadHoldings(): Promise<void> {
    const since = new Date();
    since.setDate(since.getDate() - 10);
    try {
      this.holdings.set(await this.phase3.holdings(since));
    } catch {
      this.holdings.set([]);
    }
  }
}

