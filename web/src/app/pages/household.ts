import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { formatMoney, minorUnits, shortDate } from '../core/format';
import {
  type HistoryRange,
  type HouseholdCandidate,
  type HouseholdContribution,
  type HouseholdOverview,
  type HouseholdSetup,
  Households,
  fundPositions,
  historyStart,
} from '../core/household';
import { type HouseholdReport, Phase3 } from '../core/phase3';
import { monthEnd, monthStart, toCents } from '../core/planning';
import { storedSignal } from '../core/prefs';
import { Transactions } from '../core/transactions';
import { Icon } from '../shared/icon';
import { UserAvatar, userAvatarUrl } from '../shared/user-avatar';
import { MonthSwitcher } from '../shared/month-switcher';
import { TabIndicator } from '../shared/tab-indicator';
import { HouseholdActivity } from './household/household-activity';
import { HouseholdContributionsChart } from './household/household-contributions-chart';
import { HouseholdPortfolio } from './household/household-portfolio';
import { LoanHouseholdCard } from './loans/loan-household-card';

/** Same look as an uncategorized pill (shared/pills.ts). */
const UNCATEGORIZED = { color: 'var(--text-secondary)', icon: 'circle-dashed' };

export interface CategoryLine {
  id: string;
  name: string;
  color: string;
  icon: string;
  amount: string;
  /** 0–100 of the largest category. */
  weight: number;
  /** Each member's part, compact ("Ana 30 € · Bea 30 €"). */
  split: string;
}

/** Classic /household: joint wealth, each member's place in the common fund and the selected account's monthly activity. */
@Component({
  selector: 'relay-household',
  host: { class: 'motion-children' },
  imports: [RouterLink, Icon, UserAvatar, MonthSwitcher, LoanHouseholdCard, HouseholdPortfolio, HouseholdActivity, HouseholdContributionsChart, TabIndicator],
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    h2.title { font-size: 16px; font-weight: var(--font-weight-medium); }
    .configurable { display: flex; flex-direction: column; gap: 8px; width: 100%; max-width: 420px; }
    .configurable a { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-radius: 10px;
      background-color: var(--color-surface-inset); font-size: 14px; }
    .skeleton-block { height: 220px; }
    .skeleton-strip { height: 58px; }
    .month-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; }
    .month-bar h2 { font-size: 18px; font-weight: var(--font-weight-semibold); }
    .month-bar h2::first-letter { text-transform: uppercase; }
    .section-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
    .section-head h3 { font-size: 16px; font-weight: var(--font-weight-semibold); }
    /* Common fund: the global position of each member, then the monthly chart. */
    .fund { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 12px; }
    .fund-member { --tone: var(--color-success); display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 14px;
      background-color: var(--color-surface-inset); }
    .fund-member[data-state='pending'] { --tone: var(--color-warning); }
    .fund-member[data-state='ahead'] { --tone: var(--color-blue-500); }
    .fund-who { display: flex; align-items: center; gap: 10px; }
    .fund-avatar { display: grid; place-items: center; flex-shrink: 0; width: 32px; height: 32px; overflow: hidden; border-radius: 999px; font-size: 13px;
      font-weight: var(--font-weight-semibold); color: var(--member); background-color: color-mix(in oklab, var(--member) 14%, transparent); }
    .fund-who strong { flex: 1; min-width: 0; font-weight: var(--font-weight-medium); }
    .fund-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; border-radius: 999px; font-size: 12px; white-space: nowrap;
      font-weight: var(--font-weight-medium); color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
    .fund-pill .icon { width: 13px; height: 13px; }
    .fund-figures { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 8px; font-size: 13px;
      color: var(--text-secondary); }
    .fund-figures strong { font-size: 20px; font-weight: var(--font-weight-semibold); color: var(--text-primary); font-variant-numeric: tabular-nums; }
    .fund-bar { height: 6px; overflow: hidden; border-radius: 999px; background-color: var(--color-container); }
    .fund-bar span { display: block; height: 100%; border-radius: inherit; background-color: var(--tone); }
    .chart-block { display: flex; flex-direction: column; gap: 12px; padding-top: 16px; border-top: 1px solid var(--border-secondary); }
    .mini-totals small.hint { font-size: 11.5px; color: var(--text-secondary); }
    .split { align-items: stretch; }
    /* Members this month */
    .members { display: flex; flex-direction: column; }
    .member-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 4px 10px; padding: 10px 0;
      border-top: 1px solid var(--divider); }
    .member-row:first-child { border-top: 0; padding-top: 0; }
    .member-row strong { font-weight: var(--font-weight-medium); }
    .member-dot { width: 10px; height: 10px; border-radius: 3px; background-color: var(--member); }
    .member-row .detail { grid-column: 2 / -1; font-size: 12.5px; color: var(--text-secondary); }
    /* Expenses by category, like the reports breakdown. */
    .categories { display: flex; flex-direction: column; }
    .category-row { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; align-items: center; gap: 4px 12px; padding: 8px 0;
      border-top: 1px solid var(--divider); }
    .category-row:first-child { border-top: 0; padding-top: 0; }
    .cat-icon { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 10px; font-size: 15px;
      color: var(--tone); background-color: color-mix(in srgb, var(--tone) 14%, transparent); }
    .category-name { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 14px; }
    .category-name strong { font-weight: var(--font-weight-medium); }
    .category-name small { font-size: 12px; color: var(--text-secondary); }
    .breakdown-bar { height: 4px; overflow: hidden; border-radius: 999px; background-color: var(--color-container-inset); }
    .breakdown-bar span { display: block; height: 100%; border-radius: inherit; background-color: var(--tone); }
    .category-amount { align-self: start; padding-top: 2px; font-size: 14px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums;
      white-space: nowrap; }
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

      <relay-household-portfolio [overview]="overview()" [range]="historyRange()" [loading]="historyLoading()"
        (rangeChange)="pickHistoryRange($event)" />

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

        @if (overview()?.lifetime; as lifetime) {
          <section class="card" aria-labelledby="household-fund">
            <div class="section-head">
              <h3 id="household-fund">Fondo común</h3>
              <span class="muted small">Acumulado desde el {{ date(lifetime.start_date) }} · se compara con quien más ha aportado</span>
            </div>
            <div class="fund">
              @for (member of fund(); track member.user_id) {
                <div class="fund-member" [attr.data-state]="member.state" [style.--member]="member.color">
                  <div class="fund-who">
                    <span class="fund-avatar" aria-hidden="true"><relay-user-avatar [src]="memberPhoto(member.user_id)" [initials]="member.initial" /></span>
                    <strong class="truncate">{{ member.name }}</strong>
                    <span class="fund-pill privacy-sensitive"><relay-icon [name]="member.icon" />{{ member.status }}</span>
                  </div>
                  <div class="fund-figures">
                    <span>Aportado <strong class="privacy-sensitive">{{ money(member.contributed, lifetime.currency) }}</strong></span>
                    @if (monthContribution(member.user_id); as amount) {
                      <span class="privacy-sensitive">{{ amount }} este mes</span>
                    }
                  </div>
                  <span class="fund-bar" aria-hidden="true"><span [style.width.%]="member.progress"></span></span>
                </div>
              }
            </div>
            <div class="chart-block">
              <div class="section-head">
                <h3>Aportaciones por mes</h3>
                <span class="muted small">Fondo común, en {{ lifetime.currency }}</span>
              </div>
              @if (overview()?.contribution_months; as months) {
                @if (months.length) {
                  <relay-household-contributions-chart [months]="months" [members]="chartMembers()" [currency]="lifetime.currency" [month]="month()" />
                } @else {
                  <p class="muted small">Aún no hay aportaciones al fondo común.</p>
                }
              } @else {
                <p class="muted small">No se puede mostrar el gráfico: falta un tipo de cambio.</p>
              }
            </div>
          </section>
        } @else if (!overview()) {
          <p class="card skeleton skeleton-block"></p>
        }

        @if (report(); as data) {
          <div class="mini-totals" role="group" aria-label="Resumen del mes">
            <div><span>Gastos del hogar</span><strong class="privacy-sensitive">{{ money(data.totals.expenses, data.currency) }}</strong>
              @if (Number(data.totals.mortgage_paid ?? 0) !== 0) {
                <small class="hint privacy-sensitive">Incluye {{ money(data.totals.mortgage_paid!, data.currency) }} de hipoteca</small>
              }
            </div>
            <div><span>Aportado al fondo común</span>
              <strong class="amount--income privacy-sensitive">{{ money(data.totals.contributions_common, data.currency) }}</strong></div>
            @if (Number(data.totals.contributions_specific) !== 0) {
              <div><span>Para gastos concretos</span>
                <strong class="amount--income privacy-sensitive">{{ money(data.totals.contributions_specific, data.currency) }}</strong></div>
            }
            @if (Number(data.totals.compensations ?? 0) !== 0) {
              <div><span>Compensaciones</span><strong class="privacy-sensitive">{{ money(data.totals.compensations!, data.currency) }}</strong>
                <small class="hint">Fuera de lo que cada uno aporta</small></div>
            }
            @if (Number(data.totals.withdrawals) !== 0) {
              <div><span>Retirado</span><strong class="privacy-sensitive">{{ money(data.totals.withdrawals, data.currency) }}</strong></div>
            }
            @if (data.totals.pending_count) {
              <div><span>Pendiente de revisar</span><strong class="privacy-sensitive">{{ money(data.totals.pending_amount, data.currency) }}</strong>
                <small class="hint">{{ data.totals.pending_count === 1 ? '1 entrada' : data.totals.pending_count + ' entradas' }}</small></div>
            }
            @if (Number(data.totals.other_outflows ?? 0) !== 0) {
              <div><span>Otras salidas</span><strong class="privacy-sensitive">{{ money(data.totals.other_outflows!, data.currency) }}</strong></div>
            }
            <div><span>Movimiento neto</span><strong class="privacy-sensitive">{{ signed(data.totals.net_activity, data.currency) }}</strong></div>
          </div>

          <div class="grid-2 split">
            <section class="card">
              <header>
                <h2 class="title">Miembros este mes</h2>
                <p class="muted small">Lo que aportó cada uno, su parte de los gastos y su situación en el fondo común.</p>
              </header>
              <div class="members">
                @for (member of data.members; track member.user_id) {
                  <div class="member-row" [style.--member]="positionOf(member.user_id)?.color ?? 'var(--text-subdued)'">
                    <span class="member-dot" aria-hidden="true"></span>
                    <strong class="truncate">{{ member.name }}</strong>
                    @if (positionOf(member.user_id); as position) {
                      <span class="fund-pill privacy-sensitive" [style.--tone]="position.tone"><relay-icon [name]="position.icon" />{{ position.status }}</span>
                    } @else {
                      <span></span>
                    }
                    <span class="detail privacy-sensitive">
                      Aportó {{ money(member.contributed_common ?? member.contributed, data.currency) }} al fondo · le corresponde
                      {{ money(member.share, data.currency) }} de los gastos
                      @if (Number(member.contributed_specific ?? 0) > 0) { · {{ money(member.contributed_specific!, data.currency) }} para gastos concretos }
                      @if (Number(member.compensated ?? 0) > 0) { · compensado {{ money(member.compensated!, data.currency) }} }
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
              @if (categoryLines().length) {
                <div class="categories">
                  @for (row of categoryLines(); track row.id) {
                    <div class="category-row" [style.--tone]="row.color" [attr.title]="row.split">
                      <span class="cat-icon" aria-hidden="true"><relay-icon [name]="row.icon" /></span>
                      <span class="category-name">
                        <strong class="truncate">{{ row.name }}</strong>
                        <span class="breakdown-bar" aria-hidden="true"><span [style.width.%]="row.weight"></span></span>
                        <small class="truncate privacy-sensitive">{{ row.split }}</small>
                      </span>
                      <span class="category-amount privacy-sensitive">{{ money(row.amount, data.currency) }}</span>
                    </div>
                  }
                </div>
              } @else {
                <p class="muted">No hay gastos este mes.</p>
              }
            </section>
          </div>
        } @else if (!error()) {
          <p class="card skeleton skeleton-strip"></p>
          <div class="grid-2">
            <p class="card skeleton skeleton-block"></p>
            <p class="card skeleton skeleton-block"></p>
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
  private readonly tx = inject(Transactions);
  protected readonly finance = inject(Finance);
  protected readonly Number = Number;
  protected readonly date = shortDate;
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
  /** Period of the joint wealth chart. */
  protected readonly historyRange = storedSignal<HistoryRange>('household-history-range', '1y');
  protected readonly historyLoading = signal(false);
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
  /** Each member's global position in the common fund (since the account's first movement). */
  /** The member's profile picture (get_household carries avatar_key), null without one. */
  protected memberPhoto(userId: string): string | null {
    const member = this.members().find((row) => row.user_id === userId);
    return member ? userAvatarUrl(member.user_id, member.avatar_key) : null;
  }

  protected readonly fund = computed(() => {
    const lifetime = this.overview()?.lifetime;
    return lifetime ? fundPositions(lifetime.members, lifetime.currency) : [];
  });
  private readonly positions = computed(() => new Map(this.fund().map((member) => [member.user_id, member])));
  /** Chart series in the same member order as the fund tiles, so colours match. */
  protected readonly chartMembers = computed(() => this.fund().map((member) => ({ user_id: member.user_id, name: member.name })));
  protected readonly categoryLines = computed<CategoryLine[]>(() => {
    const data = this.report();
    if (!data) return [];
    const looks = new Map(this.tx.categories().map((category) => [category.id, category]));
    const largest = Math.max(0, ...data.categories.map((row) => Math.abs(Number(row.amount))));
    return data.categories.map((row) => {
      const look = row.category_id ? looks.get(row.category_id) : undefined;
      const split = data.members
        .filter((member) => row.shares?.[member.user_id] && Number(row.shares[member.user_id]) !== 0)
        .map((member) => `${member.name} ${this.money(row.shares![member.user_id], data.currency)}`)
        .join(' · ');
      return {
        id: row.category_id ?? 'none',
        name: row.category_name || 'Sin categoría',
        color: row.category_id ? look?.color || 'var(--text-secondary)' : UNCATEGORIZED.color,
        icon: row.category_id ? look?.icon || 'shapes' : UNCATEGORIZED.icon,
        amount: row.amount,
        weight: largest > 0 ? Math.min(100, (Math.abs(Number(row.amount)) / largest) * 100) : 0,
        split,
      };
    });
  });

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    void this.tx.loadReferences().catch(() => undefined);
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

  protected positionOf(userId: string) {
    return this.positions().get(userId) ?? null;
  }

  /** "350,00 €" contributed to the common fund in the selected month, or null when nothing. */
  protected monthContribution(userId: string): string | null {
    const data = this.report();
    const member = data?.members.find((row) => row.user_id === userId);
    if (!data || !member) return null;
    const amount = member.contributed_common ?? member.contributed;
    return Number(amount) !== 0 ? this.money(amount, data.currency) : null;
  }

  protected select(id: string): void {
    this.notice.set(null);
    this.selected.set(id);
  }

  /** Reloads only the wealth history for a new period, keeping the rest of the page in place. */
  protected pickHistoryRange(range: HistoryRange): void {
    if (range === this.historyRange()) return;
    this.historyRange.set(range);
    void this.loadHistory(range);
  }

  private historyRequested = 0;

  private async loadHistory(range: HistoryRange): Promise<void> {
    const shown = this.overview();
    if (!shown) return;
    const request = ++this.historyRequested;
    this.historyLoading.set(true);
    try {
      const data = await this.households.overview(shown.account_id, this.month(), historyStart(range));
      if (request !== this.historyRequested || range !== this.historyRange()) return;
      this.overview.update((current) => (current ? { ...current, history: data.history } : current));
    } catch {
      /* the previous period stays on screen */
    } finally {
      if (request === this.historyRequested) this.historyLoading.set(false);
    }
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
    const range = this.historyRange();
    try {
      overview = await this.households.overview(selected, month, historyStart(range));
    } catch (err) {
      if (request === this.requested) this.overviewError.set(errorMessage(err));
      return;
    }
    if (request !== this.requested) return;
    this.overview.set(overview);
    // The period changed while this load was on its way.
    if (range !== this.historyRange()) void this.loadHistory(this.historyRange());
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
