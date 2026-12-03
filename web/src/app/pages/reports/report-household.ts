import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { HouseholdReport } from '../../core/household';
import type { SharedExpenses } from '../../core/reports';
import { Session } from '../../core/session';
import { Icon } from '../../shared/icon';
import { amount, money } from './format';
import { REPORT_SECTION_STYLES } from './section-styles';

interface MyHousehold {
  report: HouseholdReport;
  share: number;
  /** Put into the common fund in the period. */
  common: number;
  /** Put towards specific expenses in the period. */
  specific: number;
  /** Still to put into the common fund for the period (agreed amount or what the others put in). */
  pending: number;
  ahead: number;
  categories: { name: string; mine: number; total: number }[];
}

/** The user's part of each household account and of the shared expenses in the period. */
@Component({
  selector: 'relay-report-household',
  imports: [RouterLink, Icon],
  template: `
    @if (sharedExpenses() && shared(); as data) {
      @if (data.debt.has_data || Number(data.adjusted_expenses.amount) !== 0) {
        <div class="mini-totals">
          <div><span>{{ Number(data.debt.pending_debt.amount) > 0 ? 'Pendiente de cobrar' : 'Gastos compartidos saldados' }}</span>
            <strong class="privacy-sensitive" [class.amount--income]="Number(data.debt.pending_debt.amount) > 0">{{ money(data.debt.pending_debt) }}</strong></div>
          <div><span>Tus gastos ajustados</span><strong class="privacy-sensitive">{{ money(data.adjusted_expenses) }}</strong></div>
        </div>
      }
    }
    @for (home of households(); track home.report.account_id) {
      <div class="home-card">
        <div class="home-head">
          <a class="row-link home-name" routerLink="/household"><relay-icon name="house" />{{ home.report.account_name }}</a>
          <span class="muted small privacy-sensitive">Gasto total del hogar {{ amount(home.report.totals.expenses, home.report.currency) }}</span>
        </div>
        <div class="mini-totals">
          <div><span>Aportado al fondo común</span><strong class="privacy-sensitive amount--income">{{ amount(String(home.common), home.report.currency) }}</strong></div>
          @if (home.specific > 0) {
            <div><span>Para gastos concretos</span><strong class="privacy-sensitive">{{ amount(String(home.specific), home.report.currency) }}</strong></div>
          }
          <div><span>{{ home.pending > 0.005 ? 'Pendiente de aportar' : home.ahead > 0.005 ? 'Adelantado' : 'Aportación' }}</span>
            <strong class="privacy-sensitive" [style.color]="home.pending > 0.005 ? 'var(--color-warning)' : 'var(--amount-in)'">{{
              home.pending > 0.005 ? amount(String(home.pending), home.report.currency) : home.ahead > 0.005 ? '+' + amount(String(home.ahead), home.report.currency) : 'Al día' }}</strong></div>
          <div><span>Tu parte del gasto común</span><strong class="privacy-sensitive">{{ amount(String(home.share), home.report.currency) }}</strong></div>
        </div>
        @if (home.categories.length) {
          <div class="table-wrap">
            <table class="table report-table">
              <thead><tr><th>Categoría</th><th class="num">Tu parte</th><th class="num">Total del hogar</th></tr></thead>
              <tbody>
                @for (row of home.categories; track row.name) {
                  <tr>
                    <td>{{ row.name }}</td>
                    <td class="num privacy-sensitive strong">{{ amount(String(row.mine), home.report.currency) }}</td>
                    <td class="num muted privacy-sensitive">{{ amount(String(row.total), home.report.currency) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </div>
    }
    @if (sharedExpenses() && !households().length && shared() && !shared()!.debt.has_data && Number(shared()!.adjusted_expenses.amount) === 0) {
      <p class="muted small">No hay gastos compartidos en este periodo. Marca una transacción como gasto compartido para verla aquí.</p>
    }
  `,
  styles: [
    REPORT_SECTION_STYLES,
    `
      .home-card { display: flex; flex-direction: column; gap: 12px; padding: 14px; border-radius: 12px; background-color: var(--color-surface-inset); }
      .home-card .mini-totals > div { background-color: var(--color-container); }
      .home-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
      .home-name { font-size: 15px; }
    `,
  ],
})
export class ReportHousehold {
  readonly reports = input.required<HouseholdReport[]>();
  readonly shared = input.required<SharedExpenses | null>();
  private readonly session = inject(Session);
  protected readonly sharedExpenses = this.session.sharedExpenses;
  protected readonly Number = Number;
  protected readonly String = String;
  protected readonly amount = amount;
  protected readonly money = money;

  protected readonly households = computed<MyHousehold[]>(() => {
    const me = this.session.user()?.id;
    if (!me) return [];
    return this.reports().flatMap((report) => {
      const mine = report.members.find((member) => member.user_id === me);
      if (!mine) return [];
      const categories = report.categories
        .map((row) => ({ name: row.category_name ?? 'Sin categoría', mine: Number(row.shares?.[me] ?? 0), total: Number(row.amount) }))
        .filter((row) => row.mine !== 0)
        .sort((a, b) => b.mine - a.mine);
      return [
        {
          report,
          share: Number(mine.share),
          common: Number(mine.contributed_common ?? mine.contributed),
          specific: Number(mine.contributed_specific ?? 0),
          pending: Number(mine.common_fund?.pending ?? 0),
          ahead: Number(mine.common_fund?.ahead ?? 0),
          categories,
        },
      ];
    });
  });
}
