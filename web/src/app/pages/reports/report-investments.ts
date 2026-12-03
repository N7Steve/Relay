import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Finance } from '../../core/finance';
import type { InvestmentSummary, ReturnTrend } from '../../core/reports';
import { Icon } from '../../shared/icon';
import { money, signedMoney } from './format';
import { REPORT_SECTION_STYLES } from './section-styles';

/** Portfolio value, the period's return and flows, and the managed portfolios. */
@Component({
  selector: 'relay-report-investments',
  imports: [RouterLink, Icon],
  template: `
    @if (data(); as report) {
      <div class="mini-totals mini-totals--big">
        <div><span>Valor de la cartera</span><strong class="privacy-sensitive">{{ money(report.portfolio_value) }}</strong></div>
        <div><span>Efectivo</span><strong class="privacy-sensitive">{{ money(report.cash) }}</strong></div>
        @if (periodReturn(report); as value) {
          <div><span>Rentabilidad del periodo</span><strong class="privacy-sensitive" [class.amount--income]="Number(value.amount) > 0"
            [class.amount--debt]="Number(value.amount) < 0">{{ signedMoney(value) }}
            @if (report.return_trend; as ret) {<small>{{ trendPercent(ret) }}</small>}</strong></div>
        }
      </div>

      <h3 class="group-title">Movimientos del periodo</h3>
      <div class="flow-tiles">
        <div class="flow-tile" style="--tone: var(--color-green-500)">
          <span class="flow-icon"><relay-icon name="trending-up" /></span>
          <div><span>Aportaciones</span><strong class="privacy-sensitive">{{ money(report.totals.contributions) }}</strong></div>
        </div>
        <div class="flow-tile" style="--tone: var(--color-orange-500)">
          <span class="flow-icon"><relay-icon name="trending-down" /></span>
          <div><span>Retiradas</span><strong class="privacy-sensitive">{{ money(report.totals.withdrawals) }}</strong></div>
        </div>
      </div>

      @if (report.managed_accounts?.length) {
        <h3 class="group-title">Carteras gestionadas</h3>
        @if (report.managed_totals; as managed) {
          <div class="mini-totals">
            <div><span>Valor</span><strong class="privacy-sensitive">{{ money(managed.portfolio_value) }}</strong></div>
            <div><span>Rentabilidad del periodo</span><strong class="privacy-sensitive" [class.amount--income]="Number(managed.period_return.amount) > 0"
              [class.amount--debt]="Number(managed.period_return.amount) < 0">{{ signedMoney(managed.period_return) }}</strong></div>
            <div><span>Rentabilidad total</span>
              @if (managed.total_return_trend; as total) {
                <strong class="privacy-sensitive" [class.amount--income]="Number(total.value.amount) > 0" [class.amount--debt]="Number(total.value.amount) < 0">
                  {{ signedMoney(total.value) }} <small>{{ trendPercent(total) }}</small></strong>
              } @else {
                <strong class="muted">—</strong>
              }
            </div>
          </div>
        }
        <div class="table-wrap">
          <table class="table report-table">
            <thead><tr><th>Cuenta</th><th class="num">Rentabilidad del periodo</th><th class="num">Rentabilidad total</th><th class="num">%</th></tr></thead>
            <tbody>
              @for (row of report.managed_accounts; track row.account_id) {
                <tr>
                  <td><a class="row-link" [routerLink]="['/accounts', row.account_id]">{{ row.name || accountName(row.account_id) }}</a>
                    @if (row.tax_treatment && row.tax_treatment !== 'taxable') {<span class="pill">{{ taxLabel(row.tax_treatment) }}</span>}</td>
                  <td class="num privacy-sensitive strong" [class.amount--income]="Number(row.period_return.amount) > 0"
                    [class.amount--debt]="Number(row.period_return.amount) < 0">{{ signedMoney(row.period_return) }}</td>
                  <td class="num privacy-sensitive" [class.amount--income]="Number(row.total_return_trend?.value?.amount ?? 0) > 0"
                    [class.amount--debt]="Number(row.total_return_trend?.value?.amount ?? 0) < 0">{{ row.total_return_trend ? signedMoney(row.total_return_trend.value) : '—' }}</td>
                  <td class="num muted">{{ row.total_return_trend ? trendPercent(row.total_return_trend) : '—' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    } @else if (failed()) {
      <p class="chart-empty muted">No disponible</p>
    } @else {
      <div class="mini-totals">@for (i of [1, 2, 3, 4]; track i) {<div><p class="skeleton skeleton-line"></p></div>}</div>
      @for (row of [1, 2]; track row) {<p class="skeleton skeleton-row"></p>}
    }
  `,
  styles: [
    REPORT_SECTION_STYLES,
    `
      .flow-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 12px; }
      .flow-tile { display: flex; align-items: flex-start; gap: 12px; padding: 12px 14px; border-radius: 12px;
        background-color: color-mix(in oklab, var(--tone) 7%, var(--color-container)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 18%, transparent); }
      .flow-tile > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .flow-tile span { font-size: 12px; color: var(--text-secondary); }
      .flow-tile strong { font-size: 18px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
      .flow-icon { display: grid; place-items: center; flex-shrink: 0; width: 32px; height: 32px; border-radius: 10px; font-size: 16px;
        color: var(--tone) !important; background-color: color-mix(in oklab, var(--tone) 16%, transparent); }
    `,
  ],
})
export class ReportInvestments {
  readonly data = input.required<InvestmentSummary | null>();
  readonly failed = input.required<boolean>();
  private readonly finance = inject(Finance);
  protected readonly Number = Number;
  protected readonly money = money;
  protected readonly signedMoney = signedMoney;

  protected trendPercent(trend: ReturnTrend): string {
    return trend.percent === null || !Number.isFinite(Number(trend.percent)) ? '—' : trend.percent_formatted;
  }

  /** Return of the period, managed portfolios included (older servers only sent the trend). */
  protected periodReturn(data: InvestmentSummary): { amount: string; currency: string } | null {
    return data.period_return ?? data.return_trend?.value ?? null;
  }

  protected taxLabel(value: string): string {
    return ({ tax_deferred: 'Diferido', tax_exempt: 'Exento', tax_advantaged: 'Ventaja fiscal' } as Record<string, string>)[value] ?? value;
  }

  protected accountName(id: string): string {
    return this.finance.allAccounts().find((account) => account.id === id)?.name ?? 'Cuenta';
  }
}
