import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { formatMoney, minorUnits } from '../core/format';
import { type Holding, type InvestmentReport, Phase3 } from '../core/phase3';
import { type MoneyAmount, toCents } from '../core/planning';
import { Icon } from '../shared/icon';

type Range = '3m' | '1y';

@Component({
  selector: 'relay-investments',
  imports: [Icon],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Cartera</p>
        <h1>Inversiones</h1>
      </div>
      <div class="segmented segmented--small" role="radiogroup" aria-label="Periodo">
        <button type="button" role="radio" [attr.aria-checked]="range() === '3m'" [class.active]="range() === '3m'" (click)="range.set('3m')">3 meses</button>
        <button type="button" role="radio" [attr.aria-checked]="range() === '1y'" [class.active]="range() === '1y'" (click)="range.set('1y')">12 meses</button>
      </div>
    </header>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    @if (report(); as data) {
      <section class="hero card">
        <p class="label">Valor de la cartera</p>
        <p class="hero-value">{{ money(data.portfolio_value) }}</p>
        <div class="hero-split hero-split--wide">
          <div><p class="label">Posiciones</p><p class="figure">{{ money(data.holdings) }}</p></div>
          <div><p class="label">Efectivo</p><p class="figure">{{ money(data.cash) }}</p></div>
          <div>
            <p class="label">Plusvalía latente</p>
            <p class="figure" [class.figure--positive]="positive(data.unrealized_gains)" [class.figure--debt]="negative(data.unrealized_gains)">
              {{ money(data.unrealized_gains, true) }}
            </p>
          </div>
        </div>
      </section>
      <div class="stats">
        <section class="card stat"><p class="label">Aportaciones</p><p class="figure">{{ money(data.totals.contributions) }}</p></section>
        <section class="card stat"><p class="label">Retiradas</p><p class="figure">{{ money(data.totals.withdrawals) }}</p></section>
        <section class="card stat"><p class="label">Dividendos e intereses</p><p class="figure figure--positive">{{ income(data) }}</p></section>
        <section class="card stat"><p class="label">Operaciones</p><p class="figure">{{ data.totals.trades_count }}</p></section>
      </div>
    } @else if (!error()) {
      <p class="skeleton chart-skeleton">&nbsp;</p>
    }

    <section class="card card--flush">
      <header class="list-summary"><span>Posiciones actuales</span></header>
      @for (group of groups(); track group.account) {
        <div class="day">
          <h3 class="day-header"><span>{{ group.account }}</span></h3>
          @for (holding of group.holdings; track holding.id) {
            <div class="tx-row agenda-row">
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
              <span class="amount">{{ holding.amount }}</span>
            </div>
          }
        </div>
      } @empty {
        @if (holdings() === null) {
          @for (row of [1, 2, 3]; track row) {
            <p class="skeleton skeleton-row">&nbsp;</p>
          }
        } @else {
          <p class="empty-list muted">No hay posiciones abiertas.</p>
        }
      }
    </section>

    <p class="muted small">
      Operar, conciliar o ajustar el coste se hace en <a class="link" [href]="classic">Relay clásico <relay-icon name="external" /></a>.
    </p>
  `,
})
export class InvestmentsPage {
  private readonly phase3 = inject(Phase3);
  protected readonly range = signal<Range>('3m');
  protected readonly report = signal<InvestmentReport | null>(null);
  protected readonly holdings = signal<Holding[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly classic = classicUrl('/accounts');

  protected readonly groups = computed(() => {
    const groups = new Map<string, Holding[]>();
    for (const holding of this.holdings() ?? []) {
      groups.set(holding.account.name, [...(groups.get(holding.account.name) ?? []), holding]);
    }
    return [...groups.entries()].map(([account, holdings]) => ({ account, holdings }));
  });

  constructor() {
    void this.loadHoldings();
    effect(() => {
      const range = this.range();
      untracked(() => void this.loadReport(range));
    });
  }

  protected money(value: MoneyAmount | null | undefined, sign = false): string {
    if (!value) return '—';
    return formatMoney(toCents(value.amount, minorUnits(value.currency)), value.currency, { sign });
  }

  protected positive(value: MoneyAmount): boolean {
    return Number(value.amount) > 0;
  }

  protected negative(value: MoneyAmount): boolean {
    return Number(value.amount) < 0;
  }

  protected income(data: InvestmentReport): string {
    const total = Number(data.totals.dividends.amount) + Number(data.totals.interest.amount);
    return this.money({ amount: String(total), currency: data.totals.dividends.currency });
  }

  protected qty(value: string): string {
    return Number(value).toLocaleString('es-ES', { maximumFractionDigits: 6 });
  }

  private requested = 0;

  private async loadReport(range: Range): Promise<void> {
    const request = ++this.requested;
    const end = new Date();
    const start = new Date(end.getFullYear(), end.getMonth() - (range === '3m' ? 3 : 12), end.getDate());
    try {
      const report = await this.phase3.investmentReport(start, end);
      if (request === this.requested) this.report.set(report);
    } catch (err) {
      if (request === this.requested) this.error.set(errorMessage(err));
    }
  }

  private async loadHoldings(): Promise<void> {
    const since = new Date();
    since.setDate(since.getDate() - 10);
    try {
      this.holdings.set(await this.phase3.holdings(since));
    } catch (err) {
      this.error.set(errorMessage(err));
      this.holdings.set([]);
    }
  }
}
