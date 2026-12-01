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
import { HouseholdPortfolio } from './household/household-portfolio';
import { LoanHouseholdCard } from './loans/loan-household-card';
import { TabIndicator } from '../shared/tab-indicator';

export interface FundStatus {
  user_id: string;
  name: string;
  initial: string;
  contributed: string;
  target: string;
  hasTarget: boolean;
  share: string;
  specific: string;
  compensated: string;
  /** 0–100 of the target. */
  progress: number;
  state: 'done' | 'pending' | 'ahead';
  status: string;
  icon: string;
  tone: string;
}

/** A member's common fund contribution of the month against their target. */
export function fundStatus(member: HouseholdReport['members'][number], currency: string): FundStatus {
  const fund = member.common_fund ?? { target: '0', pending: '0', ahead: '0' };
  const contributed = member.contributed_common ?? member.contributed;
  const target = Number(fund.target);
  const pending = Number(fund.pending);
  const ahead = Number(fund.ahead);
  const money = (value: string) => formatMoney(toCents(value, minorUnits(currency)), currency);
  const state: FundStatus['state'] = pending > 0 ? 'pending' : ahead > 0 && target > 0 ? 'ahead' : 'done';
  return {
    user_id: member.user_id,
    name: member.name,
    initial: member.name.trim().charAt(0).toUpperCase(),
    contributed,
    target: fund.target,
    hasTarget: target > 0,
    share: member.share,
    specific: member.contributed_specific ?? '0',
    compensated: member.compensated ?? '0',
    progress: target > 0 ? Math.min(100, (Number(contributed) / target) * 100) : Number(contributed) > 0 ? 100 : 0,
    state,
    status: state === 'pending' ? `Faltan ${money(fund.pending)}` : state === 'ahead' ? `+${money(fund.ahead)} adelantado` : 'Al día',
    icon: state === 'pending' ? 'hourglass' : state === 'ahead' ? 'trending-up' : 'circle-check',
    tone: state === 'pending' ? 'var(--color-warning)' : state === 'ahead' ? 'var(--color-blue-500)' : 'var(--color-success)',
  };
}

/** Classic /household: joint wealth, each member's lifetime balance and the selected account's monthly activity. */
@Component({
  selector: 'relay-household',
  host: { class: 'motion-children' },
  imports: [RouterLink, Icon, MonthSwitcher, LoanHouseholdCard, HouseholdPortfolio, HouseholdActivity, TabIndicator],
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    h2.title { font-size: 16px; font-weight: var(--font-weight-medium); }
    .configurable { display: flex; flex-direction: column; gap: 8px; width: 100%; max-width: 420px; }
    .configurable a { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-radius: 10px;
      background-color: var(--color-surface-inset); font-size: 14px; }
    .category-cell { display: flex; flex-direction: column; gap: 4px; min-width: 6rem; }
    .stat .hint { font-size: 12px; color: var(--text-secondary); }
    .skeleton-stat { height: 84px; }
    .month-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; }
    .month-bar h2 { font-size: 18px; font-weight: var(--font-weight-semibold); }
    .month-bar h2::first-letter { text-transform: uppercase; }
    /* Common fund of the month: one row per member. */
    .fund-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; }
    .fund-head h3 { font-size: 16px; font-weight: var(--font-weight-semibold); }
    .fund { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .fund-member { --tone: var(--color-success); display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 14px;
      background-color: var(--color-surface-inset); }
    .fund-member[data-state='pending'] { --tone: var(--color-warning); }
    .fund-member[data-state='ahead'] { --tone: var(--color-blue-500); }
    .fund-who { display: flex; align-items: center; gap: 10px; }
    .fund-avatar { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 999px; font-size: 13px;
      font-weight: var(--font-weight-semibold); color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent); }
    .fund-who strong { flex: 1; min-width: 0; font-weight: var(--font-weight-medium); }
    .fund-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; border-radius: 999px; font-size: 12px;
      font-weight: var(--font-weight-medium); color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
    .fund-pill .icon { width: 13px; height: 13px; }
    .fund-figures { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 13px; color: var(--text-secondary); }
    .fund-figures strong { font-size: 20px; font-weight: var(--font-weight-semibold); color: var(--text-primary); font-variant-numeric: tabular-nums; }
    .fund-bar { height: 6px; overflow: hidden; border-radius: 999px; background-color: var(--color-container); }
    .fund-bar span { display: block; height: 100%; border-radius: inherit; background-color: var(--tone); }
    .members { display: flex; flex-direction: column; }
    .member-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; padding: 10px 0; border-top: 1px solid var(--divider); }
    .member-row:first-child { border-top: 0; padding-top: 0; }
    .member-row strong { font-weight: var(--font-weight-medium); }
    .member-row .detail { grid-column: 1 / -1; font-size: 12.5px; color: var(--text-secondary); }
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

      @if (accountId(); as id) {
        <section class="month-bar" aria-labelledby="household-month">
          <div>
            <h2 id="household-month">{{ monthLabel() }}</h2>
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
          <section class="card">
            <div class="fund-head">
              <h3>Fondo común del mes</h3>
              <span class="muted small">{{ fundHint() }}</span>
            </div>
            <div class="fund">
              @for (member of fund(); track member.user_id) {
                <div class="fund-member" [attr.data-state]="member.state">
                  <div class="fund-who">
                    <span class="fund-avatar" aria-hidden="true">{{ member.initial }}</span>
                    <strong class="truncate">{{ member.name }}</strong>
                    <span class="fund-pill"><relay-icon [name]="member.icon" />{{ member.status }}</span>
                  </div>
                  <div class="fund-figures">
                    <span>Aportado <strong class="privacy-sensitive">{{ money(member.contributed, data.currency) }}</strong></span>
                    @if (member.hasTarget) {
                      <span class="privacy-sensitive">de {{ money(member.target, data.currency) }}</span>
                    }
                  </div>
                  <span class="fund-bar" aria-hidden="true"><span [style.width.%]="member.progress"></span></span>
                </div>
              }
            </div>
          </section>

          <div class="stats">
            <section class="card stat"><p class="label">Gastos del hogar</p><p class="figure privacy-sensitive">{{ money(data.totals.expenses, data.currency) }}</p>
              @if (Number(data.totals.mortgage_paid ?? 0) !== 0) {
                <span class="hint privacy-sensitive">Incluye {{ money(data.totals.mortgage_paid!, data.currency) }} de hipoteca</span>
              }
            </section>
            <section class="card stat"><p class="label">Aportado al fondo común</p>
              <p class="figure figure--positive privacy-sensitive">{{ money(data.totals.contributions_common, data.currency) }}</p></section>
            @if (Number(data.totals.contributions_specific) !== 0) {
              <section class="card stat"><p class="label">Para gastos concretos</p>
                <p class="figure figure--positive privacy-sensitive">{{ money(data.totals.contributions_specific, data.currency) }}</p></section>
            }
            @if (Number(data.totals.compensations ?? 0) !== 0) {
              <section class="card stat"><p class="label">Compensaciones</p><p class="figure privacy-sensitive">{{ money(data.totals.compensations!, data.currency) }}</p>
                <span class="hint">Fuera de lo que cada uno aporta</span></section>
            }
            @if (Number(data.totals.withdrawals) !== 0) {
              <section class="card stat"><p class="label">Retirado</p><p class="figure privacy-sensitive">{{ money(data.totals.withdrawals, data.currency) }}</p></section>
            }
            @if (data.totals.pending_count) {
              <section class="card stat">
                <p class="label">Pendiente de revisar</p>
                <p class="figure privacy-sensitive">{{ money(data.totals.pending_amount, data.currency) }}</p>
                <span class="hint">{{ data.totals.pending_count === 1 ? '1 entrada' : data.totals.pending_count + ' entradas' }}</span>
              </section>
            }
            @if (Number(data.totals.other_outflows ?? 0) !== 0) {
              <section class="card stat"><p class="label">Otras salidas</p><p class="figure privacy-sensitive">{{ money(data.totals.other_outflows!, data.currency) }}</p></section>
            }
            <section class="card stat"><p class="label">Movimiento neto</p>
              <p class="figure privacy-sensitive">{{ signed(data.totals.net_activity, data.currency) }}</p></section>
          </div>

          <div class="grid-2">
            <section class="card">
              <header>
                <h2 class="title">Miembros este mes</h2>
                <p class="muted small">Su parte de los gastos y cómo va su aportación al fondo común.</p>
              </header>
              <div class="members">
                @for (member of fund(); track member.user_id) {
                  <div class="member-row">
                    <strong class="truncate">{{ member.name }}</strong>
                    <span class="fund-pill" [attr.data-state]="member.state" [style.--tone]="member.tone"><relay-icon [name]="member.icon" />{{ member.status }}</span>
                    <span class="detail privacy-sensitive">
                      Le corresponde {{ money(member.share, data.currency) }} de los gastos
                      @if (Number(member.specific) > 0) { · {{ money(member.specific, data.currency) }} para gastos concretos }
                      @if (Number(member.compensated) > 0) { · compensado {{ money(member.compensated, data.currency) }} }
                    </span>
                  </div>
                }
              </div>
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
          <p class="card skeleton skeleton-stat"></p>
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
  protected readonly monthLabel = computed(() => new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(this.month()));
  /** Each member's common fund status this month (classic «Miembros este mes»). */
  protected readonly fund = computed(() => {
    const data = this.report();
    if (!data) return [];
    return data.members.map((member) => fundStatus(member, data.currency));
  });
  protected readonly fundHint = computed(() => {
    const members = this.report()?.members ?? [];
    const agreed = members.map((member) => member.monthly_contribution).filter((value): value is string => value != null);
    if (!members.length) return '';
    if (agreed.length === members.length) {
      const amounts = new Set(agreed.map(Number));
      const currency = this.report()!.currency;
      return amounts.size === 1 ? `Aportación pactada: ${this.money(agreed[0], currency)} al mes por persona` : 'Según la aportación pactada de cada uno';
    }
    return 'Sin aportación pactada: se compara con quien más ha aportado este mes';
  });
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
