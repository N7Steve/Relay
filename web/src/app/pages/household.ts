import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { formatMoney, minorUnits } from '../core/format';
import { type HouseholdCandidate, type HouseholdContribution, type HouseholdOverview, type HouseholdSetup, Households } from '../core/household';
import { type HouseholdReport, Phase3 } from '../core/phase3';
import { monthEnd, monthStart, toCents } from '../core/planning';
import { Icon } from '../shared/icon';
import { MonthSwitcher } from '../shared/month-switcher';
import { HouseholdActivity } from './household/household-activity';
import { HouseholdLifetime, HouseholdPortfolio } from './household/household-portfolio';
import { LoanHouseholdCard } from './loans/loan-household-card';
import { TabIndicator } from '../shared/tab-indicator';

/** Classic /household: joint wealth, each member's lifetime balance and the selected account's monthly activity. */
@Component({
  selector: 'relay-household',
  host: { class: 'motion-children' },
  imports: [RouterLink, Icon, MonthSwitcher, LoanHouseholdCard, HouseholdPortfolio, HouseholdLifetime, HouseholdActivity, TabIndicator],
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    .activity-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    h2.title { font-size: 16px; font-weight: var(--font-weight-medium); }
    .activity-head h2 { font-size: 18px; font-weight: var(--font-weight-medium); }
    .configurable { display: flex; flex-direction: column; gap: 8px; width: 100%; max-width: 420px; }
    .configurable a { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-radius: 10px;
      background-color: var(--color-surface-inset); font-size: 14px; }
    .category-cell { display: flex; flex-direction: column; gap: 4px; min-width: 6rem; }
    .stat .hint { font-size: 12px; color: var(--text-secondary); }
    .skeleton-stat { height: 84px; }
  `,
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Cuentas compartidas</p>
        <h1>Hogar</h1>
        <p class="muted">Finanzas compartidas, actividad mensual y evolución del patrimonio.</p>
      </div>
      @if (canWrite() && accountId(); as id) {
        <a class="button button--secondary" [routerLink]="['/household/setup', id]"><relay-icon name="settings" />Configurar hogar</a>
      }
    </header>

    @if (householdAccounts().length === 0 && finance.accounts()) {
      <section class="card empty-state">
        <span class="empty-icon"><relay-icon name="house" /></span>
        <h2>No participas en ninguna cuenta de hogar</h2>
        <p class="muted">Configura los miembros de una cuenta compartida para repartir sus gastos y registrar aportaciones.</p>
        @if (configurable().length) {
          <div class="configurable">
            @for (account of configurable(); track account.id) {
              <a [routerLink]="['/household/setup', account.id]"><strong>{{ account.name }}</strong><span class="link">Configurar <relay-icon name="arrow-right" /></span></a>
            }
          </div>
        }
      </section>
    } @else {
      @if (overviewError(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }

      <relay-household-portfolio [overview]="overview()" />

      @if (overview(); as data) {
        @if (data.accounts.length > 1) {
          <div class="segmented segmented--small" role="radiogroup" aria-label="Cuentas del hogar" relayTabIndicator>
            @for (account of data.accounts; track account.account_id) {
              <button type="button" role="radio" [attr.aria-checked]="account.account_id === accountId()"
                [class.active]="account.account_id === accountId()" (click)="select(account.account_id)">{{ account.name }}</button>
            }
          </div>
        }
      }

      @if (accountId() || !overview()) {
        <relay-household-lifetime [lifetime]="overview()?.lifetime ?? null" [loading]="!overview()" />
      }

      @if (accountId(); as id) {
        <section class="activity-head" aria-labelledby="household-activity">
          <div>
            <h2 id="household-activity">Actividad mensual</h2>
            <p class="muted small">{{ accountName() }}</p>
          </div>
          <relay-month-switcher [month]="month()" (monthChange)="month.set($event)" />
        </section>

        @if (notice(); as message) {
          <p class="alert alert--ok" role="status"><relay-icon name="circle-check" />{{ message }}</p>
        }
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }

        @if (report(); as data) {
          <div class="stats">
            <section class="card stat"><p class="label">Gastos</p><p class="figure privacy-sensitive">{{ money(data.totals.expenses, data.currency) }}</p></section>
            <section class="card stat"><p class="label">Aportaciones al fondo común</p>
              <p class="figure figure--positive privacy-sensitive">{{ money(data.totals.contributions_common, data.currency) }}</p></section>
            <section class="card stat"><p class="label">Aportaciones a gastos concretos</p>
              <p class="figure figure--positive privacy-sensitive">{{ money(data.totals.contributions_specific, data.currency) }}</p></section>
            <section class="card stat"><p class="label">Retirado</p><p class="figure privacy-sensitive">{{ money(data.totals.withdrawals, data.currency) }}</p></section>
            <section class="card stat">
              <p class="label">Pendiente de revisar</p>
              <p class="figure privacy-sensitive">{{ money(data.totals.pending_amount, data.currency) }}</p>
              <span class="hint">{{ data.totals.pending_count === 1 ? '1 entrada' : data.totals.pending_count + ' entradas' }}</span>
            </section>
            <section class="card stat"><p class="label">Otras salidas</p><p class="figure privacy-sensitive">{{ money(data.totals.other_outflows ?? '0', data.currency) }}</p></section>
            <section class="card stat"><p class="label">Movimiento neto del mes</p>
              <p class="figure privacy-sensitive">{{ signed(data.totals.net_activity, data.currency) }}</p></section>
            @if (Number(data.totals.mortgage_paid ?? 0) !== 0) {
              <section class="card stat"><p class="label">Pagos de hipoteca del mes</p>
                <p class="figure privacy-sensitive">{{ money(data.totals.mortgage_paid!, data.currency) }}</p></section>
            }
          </div>

          <div class="grid-2">
            <section class="card">
              <header class="card-header"><h2>Miembros este mes</h2></header>
              <div class="category-bars">
                @for (member of data.members; track member.user_id) {
                  <div class="member">
                    <div class="allocation-head">
                      <strong>{{ member.name }}</strong>
                      <span class="amount privacy-sensitive" [class.amount--income]="Number(member.balance) > 0" [class.amount--debt]="Number(member.balance) < 0">
                        {{ signed(member.balance, data.currency) }}
                      </span>
                    </div>
                    <p class="muted small privacy-sensitive">
                      Aportó {{ money(member.contributed, data.currency) }} · le corresponde {{ money(member.share, data.currency) }}
                      @if (Number(member.withdrawn) > 0) {
                        · retiró {{ money(member.withdrawn, data.currency) }}
                      }
                    </p>
                  </div>
                }
              </div>
              <p class="muted small">Saldo positivo: ha puesto más de su parte.</p>
            </section>

            <section class="card">
              <header>
                <h2 class="title">Gastos por categoría</h2>
                <p class="muted small">Gasto del mes y la parte de cada miembro.</p>
              </header>
              @if (data.categories.length) {
                <div class="table-wrap">
                  <table class="table">
                    <thead>
                      <tr>
                        <th scope="col">Categoría</th>
                        <th scope="col">Total</th>
                        @for (member of data.members; track member.user_id) {
                          <th scope="col">{{ member.name }}</th>
                        }
                      </tr>
                    </thead>
                    <tbody>
                      @for (row of data.categories; track row.category_id) {
                        <tr>
                          <th scope="row">
                            <span class="category-cell">
                              {{ row.category_name || 'Sin categoría' }}
                              <span class="progress progress--thin privacy-sensitive" aria-hidden="true"><span [style.width.%]="weight(row.amount, largest())"></span></span>
                            </span>
                          </th>
                          <td class="privacy-sensitive">{{ money(row.amount, data.currency) }}</td>
                          @for (member of data.members; track member.user_id) {
                            <td class="privacy-sensitive">{{ row.shares?.[member.user_id] ? money(row.shares![member.user_id], data.currency) : 'Sin parte' }}</td>
                          }
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              } @else {
                <p class="muted">No hay gastos este mes.</p>
              }
            </section>
          </div>
        } @else if (!error()) {
          <div class="stats">
            @for (tile of [1, 2, 3, 4]; track tile) {
              <p class="card skeleton skeleton-stat"></p>
            }
          </div>
        }

        <relay-household-activity [overview]="overview()" [members]="members()" [contributions]="contributions()" [candidates]="candidates()"
          [accountId]="id" [month]="month()" [canWrite]="canWrite()" (changed)="changed($event)" />

        <relay-loan-household-card [accountId]="id" />
      }
    }
  `,
})
export class HouseholdPage {
  private readonly phase3 = inject(Phase3);
  private readonly households = inject(Households);
  protected readonly finance = inject(Finance);
  protected readonly Number = Number;
  /** ?account=<id>, e.g. after configuring a household. */
  readonly account = input<string | undefined>();
  protected readonly month = signal(monthStart(new Date()));
  protected readonly selected = signal<string | null>(null);
  protected readonly overview = signal<HouseholdOverview | null>(null);
  protected readonly overviewError = signal<string | null>(null);
  protected readonly report = signal<HouseholdReport | null>(null);
  protected readonly setup = signal<HouseholdSetup | null>(null);
  protected readonly contributions = signal<HouseholdContribution[] | null>(null);
  protected readonly candidates = signal<HouseholdCandidate[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  /** Bumped after a write: reloads without blanking what is on screen. */
  private readonly version = signal(0);

  protected readonly householdAccounts = computed(() => (this.finance.accounts() ?? []).filter((account) => account.household));
  /** Shared accounts the user could turn into a household account. */
  protected readonly configurable = computed(() =>
    (this.finance.accounts() ?? []).filter((account) => account.shared && !account.household && account.capabilities.write),
  );
  protected readonly accountId = computed(() => this.overview()?.account_id ?? null);
  protected readonly accountName = computed(() => {
    const data = this.overview();
    return data?.accounts.find((account) => account.account_id === data.account_id)?.name ?? '';
  });
  protected readonly canWrite = computed(() => {
    const data = this.overview();
    return data?.accounts.find((account) => account.account_id === data.account_id)?.capabilities.write === true;
  });
  protected readonly members = computed(() => this.setup()?.members ?? []);
  protected readonly largest = computed(() => Math.max(0, ...(this.report()?.categories ?? []).map((row) => Math.abs(Number(row.amount)))));

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    effect(() => {
      const account = this.account();
      if (account) untracked(() => this.selected.set(account));
    });
    effect(() => {
      const hasHousehold = this.householdAccounts().length > 0;
      const selected = this.selected();
      const month = this.month();
      this.version();
      if (hasHousehold) untracked(() => void this.load(selected, month));
    });
  }

  protected select(id: string): void {
    this.notice.set(null);
    this.selected.set(id);
  }

  protected changed(message: string): void {
    this.notice.set(message);
    this.version.update((value) => value + 1);
  }

  protected money(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency);
  }

  protected signed(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency, { sign: true });
  }

  protected weight(amount: string, largest: number): number {
    return largest > 0 ? Math.min(100, (Math.abs(Number(amount)) / largest) * 100) : 0;
  }

  private requested = 0;
  private shown: string | null = null;

  private async load(selected: string | null, month: Date): Promise<void> {
    const request = ++this.requested;
    const key = `${selected}|${month.getTime()}`;
    // A new account or month starts from skeletons; a reload after a write keeps the figures in place.
    if (key !== this.shown) {
      this.shown = key;
      this.report.set(null);
      this.contributions.set(null);
      this.candidates.set(null);
      this.error.set(null);
      const shown = this.overview();
      if (shown && selected && selected !== shown.account_id) this.overview.set(null);
    }
    this.overviewError.set(null);
    let overview: HouseholdOverview;
    try {
      overview = await this.households.overview(selected, month);
    } catch (err) {
      if (request === this.requested) this.overviewError.set(errorMessage(err));
      return;
    }
    if (request !== this.requested) return;
    this.overview.set(overview);
    const id = overview.account_id;
    if (!id) return;
    const end = monthEnd(month);
    const [report, setup, contributions, candidates] = await Promise.allSettled([
      this.phase3.householdReport(id, month, end),
      this.households.setup(id),
      this.households.contributions(id, month),
      this.households.candidates(id, month),
    ]);
    if (request !== this.requested) return;
    this.report.set(report.status === 'fulfilled' ? report.value : null);
    this.setup.set(setup.status === 'fulfilled' ? setup.value : null);
    this.contributions.set(contributions.status === 'fulfilled' ? contributions.value : []);
    this.candidates.set(candidates.status === 'fulfilled' ? candidates.value : []);
    const failed = [report, setup, contributions, candidates].find((result) => result.status === 'rejected');
    this.error.set(failed ? errorMessage((failed as PromiseRejectedResult).reason) : null);
  }
}
