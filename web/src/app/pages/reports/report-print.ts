import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Api, errorMessage } from '../../core/api';
import { formatMoney, isoDate, minorUnits, parseDate } from '../../core/format';
import type { MoneyAmount } from '../../core/planning';
import {
  type ActivityReport,
  type InvestmentSummary,
  type NetWorthSnapshot,
  PERIOD_TYPES,
  type ReportPeriod,
  type ReportPeriodType,
  Reports,
  customMonthEnd,
  customMonthStart,
  periodFor,
  periodLabel,
} from '../../core/reports';
import { Session } from '../../core/session';
import { SettingsApi } from '../../core/settings';
import { Icon } from '../../shared/icon';
import { ACCOUNT_TYPE_LABELS } from '../../core/finance';
import { BreakdownApi, type BreakdownGroup, type TransactionsBreakdown, groupLabel, shareOf } from './breakdown-api';

export interface PrintMonth {
  label: string;
  income: number;
  expenses: number;
  net: number;
  current: boolean;
}

/** The custom months of a period, clipped to it (classic build_trends_data). At most 24. */
export function periodMonths(period: Pick<ReportPeriod, 'start' | 'end'>, startDay = 1): { start: Date; end: Date }[] {
  const months: { start: Date; end: Date }[] = [];
  let cursor = customMonthStart(period.start, startDay);
  while (cursor <= period.end && months.length < 24) {
    const end = customMonthEnd(cursor, startDay);
    months.push({ start: cursor < period.start ? period.start : cursor, end: end > period.end ? period.end : end });
    cursor = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1);
  }
  return months;
}

interface BudgetRow {
  owner_id: string | null;
  start_date: string;
  actual_spending: string;
  allocated_spending: string;
}

/**
 * Share of the month's budget already spent (classic calculate_budget_performance):
 * the user's own budget for that month, else the household one; null without one.
 */
export function budgetUsed(budgets: readonly BudgetRow[], start: string, userId: string | null): number | null {
  const month = budgets.filter((row) => row.start_date === start);
  const budget = month.find((row) => row.owner_id === userId) ?? month.find((row) => row.owner_id === null);
  if (!budget) return null;
  const allocated = Number(budget.allocated_spending);
  return allocated > 0 ? Math.round((Number(budget.actual_spending) / allocated) * 1000) / 10 : 0;
}

/** Savings rate as a whole percentage (0 without income), as the classic print. */
export function savingsRate(income: number, net: number): number {
  return income > 0 ? Math.round((net / income) * 100) : 0;
}

type InvestmentPrint = InvestmentSummary & {
  top_holdings?: { ticker: string; name: string; weight: string; value: MoneyAmount; return_percent: string | null }[];
};

const monthName = new Intl.DateTimeFormat('es-ES', { month: 'short', year: 'numeric' });
const longDate = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * Printable report (classic reports/print): summary, net worth, monthly trend,
 * investments and income/expenses by category on a plain page that opens the
 * print dialog once loaded. Opened in its own tab from Informes.
 */
@Component({
  selector: 'relay-report-print',
  imports: [Icon, RouterLink],
  styles: `
    :host { display: block; min-height: 100vh; background-color: var(--color-container); color: var(--text-primary); }
    .page { max-width: 860px; margin: 0 auto; padding: 32px 24px 48px; display: flex; flex-direction: column; gap: 28px; }
    .tools { display: flex; gap: 8px; justify-content: flex-end; }
    header h1 { font-size: 26px; font-weight: var(--font-weight-semibold); letter-spacing: -0.02em; }
    header p { margin-top: 4px; color: var(--text-secondary); font-size: 14px; }
    header .period { font-size: 16px; color: var(--text-primary); }
    h2 { padding-bottom: 6px; margin-bottom: 12px; border-bottom: 1px solid var(--border-primary); font-size: 13px; font-weight: var(--font-weight-semibold);
      letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-secondary); }
    h3 { margin: 14px 0 6px; font-size: 14px; font-weight: var(--font-weight-medium); }
    .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 16px; }
    .metric span { display: block; font-size: 12px; color: var(--text-secondary); }
    .metric strong { display: block; margin-top: 2px; font-size: 20px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .metric small { font-size: 12px; color: var(--text-secondary); }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { padding: 6px 8px; font-size: 11px; font-weight: var(--font-weight-semibold); text-align: left; text-transform: uppercase; letter-spacing: 0.04em;
      color: var(--text-secondary); border-bottom: 1px solid var(--border-secondary); }
    td { padding: 5px 8px; border-bottom: 1px solid var(--border-primary); }
    tfoot td { font-weight: var(--font-weight-semibold); border-bottom: 0; border-top: 1px solid var(--border-secondary); }
    .r { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .sub td:first-child { padding-left: 22px; color: var(--text-secondary); }
    .hl td { background-color: var(--color-surface-inset); }
    .in { color: var(--amount-in); } .out { color: var(--amount-out); }
    .muted { color: var(--text-secondary); }
    .note { margin-top: 6px; font-size: 12px; color: var(--text-secondary); }
    .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
    .skeleton-block { height: 120px; border-radius: 12px; }
    section { break-inside: avoid; }
    @media (max-width: 640px) { .cols { grid-template-columns: 1fr; } .page { padding: 20px 16px 32px; } }
    @media print {
      :host { background: #fff; color: #000; }
      .tools { display: none; }
      .page { max-width: none; padding: 0; gap: 18px; }
    }
  `,
  template: `
    <div class="page">
      <div class="tools">
        <a class="button button--secondary button--small" routerLink="/reports"><relay-icon name="arrow-left" />Informes</a>
        <button type="button" class="button button--primary button--small" [disabled]="!ready()" (click)="print()"><relay-icon name="printer" />Imprimir</button>
      </div>

      <header>
        <h1>Informe financiero</h1>
        <p class="period">{{ label() }} · {{ range() }}</p>
        <p>{{ familyName() }} · Generado el {{ today }}</p>
      </header>

      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }

      @if (ready()) {
        @if (activity(); as a) {
          <section>
            <h2>Resumen</h2>
            <div class="metrics">
              <div class="metric"><span>Ingresos</span><strong class="in">{{ money(a.current.income) }}</strong>
                @if (Number(a.income_change_percent)) {<small>{{ change(a.income_change_percent) }} frente al periodo anterior</small>}</div>
              <div class="metric"><span>Gastos</span><strong class="out">{{ money(a.current.expenses) }}</strong>
                @if (Number(a.expense_change_percent)) {<small>{{ change(a.expense_change_percent) }} frente al periodo anterior</small>}</div>
              <div class="metric"><span>Ahorro neto</span><strong [class.in]="Number(a.net_savings.amount) >= 0" [class.out]="Number(a.net_savings.amount) < 0">{{ money(a.net_savings) }}</strong>
                @if (rate(a)) {<small>{{ rate(a) }} % de los ingresos</small>}</div>
              @if (budget() !== null) {
                <div class="metric"><span>Presupuesto</span><strong>{{ budget() }} %</strong><small>gastado este mes</small></div>
              }
              @if (Number(a.current.investment_return.amount)) {
                <div class="metric"><span>Rentabilidad gestionada</span><strong>{{ signed(a.current.investment_return) }}</strong></div>
              }
            </div>
          </section>
        }

        @if (netWorth(); as nw) {
          <section>
            <h2>Patrimonio neto</h2>
            <div class="metrics">
              <div class="metric"><span>Patrimonio actual</span><strong>{{ money(nw.net_worth) }}</strong></div>
              <div class="metric"><span>Activos</span><strong class="in">{{ money(nw.assets) }}</strong></div>
              <div class="metric"><span>Deudas</span><strong class="out">{{ money(nw.liabilities) }}</strong></div>
            </div>
            <div class="cols">
              <div>
                <h3>Activos</h3>
                <table><tbody>
                  @for (group of nw.asset_groups ?? []; track group.key) {
                    <tr><td>{{ typeName(group.key, group.name) }} <span class="muted">({{ group.accounts_count }})</span></td><td class="r">{{ amount(group.total, nw.currency) }}</td></tr>
                  }
                </tbody></table>
              </div>
              <div>
                <h3>Deudas</h3>
                <table><tbody>
                  @for (group of nw.liability_groups ?? []; track group.key) {
                    <tr><td>{{ typeName(group.key, group.name) }} <span class="muted">({{ group.accounts_count }})</span></td><td class="r">{{ amount(group.total, nw.currency) }}</td></tr>
                  } @empty {
                    <tr><td class="muted">Sin deudas</td><td></td></tr>
                  }
                </tbody></table>
              </div>
            </div>
          </section>
        }

        @if (months().length > 1) {
          <section>
            <h2>Tendencia mensual</h2>
            <table>
              <thead><tr><th>Mes</th><th class="r">Ingresos</th><th class="r">Gastos</th><th class="r">Neto</th><th class="r">Ahorro</th></tr></thead>
              <tbody>
                @for (month of months(); track month.label) {
                  <tr [class.hl]="month.current">
                    <td>{{ month.label }}{{ month.current ? ' *' : '' }}</td>
                    <td class="r in">{{ num(month.income) }}</td>
                    <td class="r out">{{ num(month.expenses) }}</td>
                    <td class="r" [class.in]="month.net >= 0" [class.out]="month.net < 0">{{ num(month.net) }}</td>
                    <td class="r">{{ savings(month.income, month.net) }} %</td>
                  </tr>
                }
              </tbody>
              @if (average(); as avg) {
                <tfoot><tr><td>Media</td><td class="r in">{{ num(avg.income) }}</td><td class="r out">{{ num(avg.expenses) }}</td>
                  <td class="r" [class.in]="avg.net >= 0" [class.out]="avg.net < 0">{{ num(avg.net) }}</td><td class="r">{{ avg.rate }} %</td></tr></tfoot>
              }
            </table>
            @if (hasCurrentMonth()) {<p class="note">* Mes en curso, aún incompleto.</p>}
          </section>
        }

        @if (investments(); as inv) {
          @if (Number(inv.portfolio_value.amount)) {
            <section>
              <h2>Inversiones</h2>
              <div class="metrics">
                <div class="metric"><span>Valor de la cartera</span><strong>{{ money(inv.portfolio_value) }}</strong></div>
                @if (inv.return_trend; as trend) {
                  <div class="metric"><span>Rentabilidad del periodo</span><strong [class.in]="Number(trend.value.amount) > 0" [class.out]="Number(trend.value.amount) < 0">{{ signed(trend.value) }}</strong>
                    <small>{{ trend.percent_formatted }}</small></div>
                }
                <div class="metric"><span>Ganancias latentes</span><strong>{{ signed(inv.unrealized_gains) }}</strong></div>
                <div class="metric"><span>Aportaciones</span><strong class="in">{{ money(inv.totals.contributions) }}</strong><small>en el periodo</small></div>
                <div class="metric"><span>Retiradas</span><strong class="out">{{ money(inv.totals.withdrawals) }}</strong><small>en el periodo</small></div>
              </div>
              @if (inv.top_holdings?.length) {
                <h3>Principales posiciones</h3>
                <table>
                  <thead><tr><th>Valor</th><th class="r">Peso</th><th class="r">Importe</th><th class="r">Rentabilidad</th></tr></thead>
                  <tbody>
                    @for (holding of inv.top_holdings; track holding.ticker) {
                      <tr><td><strong>{{ holding.ticker }}</strong> <span class="muted">{{ holding.name }}</span></td>
                        <td class="r">{{ percent(holding.weight) }}</td><td class="r">{{ money(holding.value) }}</td>
                        <td class="r" [class.in]="Number(holding.return_percent) > 0" [class.out]="Number(holding.return_percent) < 0">{{ holding.return_percent === null ? '—' : percent(holding.return_percent) }}</td></tr>
                    }
                  </tbody>
                </table>
              }
            </section>
          }
        }

        @if (breakdown(); as b) {
          @if (incomeGroups().length || expenseGroups().length) {
            <section>
              <h2>Ingresos y gastos por categoría</h2>
              <div class="cols">
                @for (side of sides(); track side.title) {
                  <div>
                    <h3>{{ side.title }} <span [class]="side.tone">{{ amount(side.total, b.currency) }}</span></h3>
                    <table>
                      <thead><tr><th>Categoría</th><th class="r">Importe</th><th class="r">%</th></tr></thead>
                      <tbody>
                        @for (group of side.rows; track group.key) {
                          <tr><td>{{ groupName(group) }}</td><td class="r">{{ amount(group.total, b.currency) }}</td><td class="r muted">{{ share(group.total, side.total) }}</td></tr>
                          @for (sub of group.subcategories; track sub.category_id) {
                            <tr class="sub"><td>{{ sub.name }}</td><td class="r">{{ amount(sub.total, b.currency) }}</td><td class="r muted">{{ share(sub.total, side.total) }}</td></tr>
                          }
                        }
                      </tbody>
                    </table>
                  </div>
                }
              </div>
            </section>
          }
          @if (b.valuations.length) {
            <section>
              <h2>Movimientos de mercado</h2>
              <table><tbody>
                @for (row of b.valuations; track row.account_id) {
                  <tr><td>{{ row.name }}</td><td class="r" [class.in]="Number(row.amount.amount) > 0" [class.out]="Number(row.amount.amount) < 0">{{ signed(row.amount) }}</td></tr>
                }
              </tbody></table>
              <p class="note">Revalorización de carteras gestionadas; no cuenta como ingreso ni gasto.</p>
            </section>
          }
        }
      } @else {
        @for (block of [1, 2, 3]; track block) {<p class="skeleton skeleton-block"></p>}
      }
    </div>
  `,
})
export class ReportPrintPage {
  private readonly route = inject(ActivatedRoute);
  private readonly reports = inject(Reports);
  private readonly breakdownApi = inject(BreakdownApi);
  private readonly settings = inject(SettingsApi);
  private readonly session = inject(Session);
  private readonly api = inject(Api);
  protected readonly Number = Number;
  protected readonly today = longDate.format(new Date());

  protected readonly period = signal<ReportPeriod>(periodFor('monthly'));
  protected readonly activity = signal<ActivityReport | null>(null);
  protected readonly netWorth = signal<NetWorthSnapshot | null>(null);
  protected readonly investments = signal<InvestmentPrint | null>(null);
  protected readonly breakdown = signal<TransactionsBreakdown | null>(null);
  protected readonly months = signal<PrintMonth[]>([]);
  protected readonly budget = signal<number | null>(null);
  protected readonly ready = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly label = computed(() => periodLabel(this.period()));
  protected readonly range = computed(() => `${longDate.format(this.period().start)} – ${longDate.format(this.period().end)}`);
  protected readonly familyName = computed(() => this.session.family()?.name ?? 'Relay');
  protected readonly currency = computed(() => this.activity()?.currency ?? this.session.family()?.currency ?? 'EUR');
  protected readonly hasCurrentMonth = computed(() => this.months().some((month) => month.current));
  protected readonly average = computed(() => {
    const rows = this.months();
    if (!rows.length) return null;
    const sum = (pick: (row: PrintMonth) => number) => rows.reduce((total, row) => total + pick(row), 0);
    const income = sum((row) => row.income);
    const net = sum((row) => row.net);
    return { income: income / rows.length, expenses: sum((row) => row.expenses) / rows.length, net: net / rows.length, rate: savingsRate(income, net) };
  });
  protected readonly incomeGroups = computed(() => this.groups('income'));
  protected readonly expenseGroups = computed(() => this.groups('expense'));
  protected readonly sides = computed(() => {
    const totals = this.breakdown()?.totals;
    return [
      { title: 'Ingresos', tone: 'in', rows: this.incomeGroups(), total: totals?.income ?? '0' },
      { title: 'Gastos', tone: 'out', rows: this.expenseGroups(), total: totals?.expense ?? '0' },
    ].filter((side) => side.rows.length);
  });

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    const query = this.route.snapshot.queryParamMap;
    const startDay = await this.settings
      .family()
      .then((family) => family.month_start_day || 1)
      .catch(() => 1);
    const type = (PERIOD_TYPES.some((option) => option.value === query.get('type')) ? query.get('type') : 'monthly') as ReportPeriodType;
    const start = query.get('start');
    const end = query.get('end');
    const period: ReportPeriod =
      start && end && /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start <= end
        ? { type, start: parseDate(start), end: parseDate(end) }
        : periodFor(type, new Date(), undefined, startDay);
    this.period.set(period);
    document.title = `Informe financiero · ${periodLabel(period)}`;

    const optional = <T>(promise: Promise<T>) => promise.catch(() => null);
    const today = isoDate(new Date());
    try {
      const slices = periodMonths(period, startDay);
      // Like classic, only the current month shows how much of the budget is used.
      const currentMonth = period.type === 'monthly' && isoDate(period.start) === isoDate(customMonthStart(new Date(), startDay));
      const [activity, netWorth, investments, breakdown, monthly, budgets] = await Promise.all([
        this.reports.activity(period),
        optional(this.reports.netWorthSnapshot()),
        optional(this.reports.investments(period) as Promise<InvestmentPrint>),
        optional(this.breakdownApi.breakdown(period)),
        slices.length > 1 ? Promise.all(slices.map((slice) => this.reports.activity({ type: 'custom', ...slice }))) : Promise.resolve([]),
        currentMonth ? optional(this.api.action<{ data: BudgetRow[] }>('list_budgets', { page: 1, per_page: 25 })) : Promise.resolve(null),
      ]);
      this.budget.set(budgets ? budgetUsed(budgets.data, isoDate(period.start), this.session.user()?.id ?? null) : null);
      this.activity.set(activity);
      this.netWorth.set(netWorth);
      this.investments.set(investments);
      this.breakdown.set(breakdown);
      this.months.set(
        monthly.map((report, index) => {
          const income = Number(report.current.income.amount);
          const expenses = Number(report.current.expenses.amount);
          const slice = slices[index];
          return {
            label: monthName.format(customMonthEnd(slice.start, startDay)),
            income,
            expenses,
            net: income - expenses,
            current: isoDate(slice.start) <= today && today <= isoDate(slice.end),
          };
        }),
      );
      this.ready.set(true);
      // Like classic: open the print dialog once the page has rendered.
      setTimeout(() => window.print(), 500);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private groups(type: 'income' | 'expense'): BreakdownGroup[] {
    return (this.breakdown()?.groups ?? []).filter((group) => group.type === type).sort((a, b) => Number(b.total) - Number(a.total));
  }

  protected print(): void {
    window.print();
  }

  protected rate(a: ActivityReport): number {
    return savingsRate(Number(a.current.income.amount), Number(a.net_savings.amount));
  }

  protected savings(income: number, net: number): number {
    return savingsRate(income, net);
  }

  protected change(value: string | null): string {
    const number = Number(value ?? 0);
    return `${number > 0 ? '+' : ''}${number.toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  }

  protected money(value: MoneyAmount): string {
    return this.amount(value.amount, value.currency);
  }

  protected signed(value: MoneyAmount): string {
    return formatMoney(Math.round(Number(value.amount) * minorUnits(value.currency)), value.currency, { sign: true });
  }

  protected amount(value: string, currency: string): string {
    return formatMoney(Math.round(Number(value) * minorUnits(currency)), currency);
  }

  protected num(value: number): string {
    return this.amount(String(value), this.currency());
  }

  protected groupName(group: BreakdownGroup): string {
    return groupLabel(group);
  }

  protected typeName(key: string, name: string): string {
    return ACCOUNT_TYPE_LABELS[key] ?? name;
  }

  protected share(value: string, total: string): string {
    return shareOf(value, total);
  }

  protected percent(value: string): string {
    return `${Number(value).toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  }
}
