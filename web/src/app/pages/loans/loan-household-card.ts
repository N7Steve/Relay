import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { parseDate, shortDate } from '../../core/format';
import { type LoanDetail, Loans, RATE_TYPES, indexName, loanMoney, loanPercent, monthLabel, monthsLabel } from '../../core/loans';
import { type LoanListItem, Phase3 } from '../../core/phase3';
import { Icon } from '../../shared/icon';
import { Sparkline } from '../../shared/sparkline';

/** Loans tied to a household account: the account itself, or the loans it pays; exported for tests. */
export function householdLoans(loans: readonly LoanListItem[], accountId: string): LoanListItem[] {
  return loans.filter((item) => item.account.id === accountId || item.summary.paying_account_id === accountId);
}

/** «hoy», «mañana», «en 12 días» or «hace 3 días» until a payment date; exported for tests. */
export function paymentCountdown(date: string, today = new Date()): string {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const days = Math.round((parseDate(date).getTime() - start) / 86_400_000);
  if (days === 0) return 'hoy';
  if (days === 1) return 'mañana';
  if (days === -1) return 'ayer';
  return days > 0 ? `en ${days} días` : `hace ${-days} días`;
}

/**
 * Mortgage summary for the Hogar page: what is still owed against the original
 * principal (ring), the next instalment with its principal/interest split, the
 * current rate with the next revision and the index it follows, and the
 * remaining term.
 */
@Component({
  selector: 'relay-loan-household-card',
  imports: [RouterLink, Icon, Sparkline],
  template: `
    @for (item of matches(); track item.account.id) {
      @let detail = details()[item.account.id];
      @let instalment = detail?.current_instalment;
      @let next = detail?.rate?.next_revision;
      <section class="card hl" [attr.aria-label]="item.account.name">
        <header class="card-header">
          <h2>
            <span class="hl-badge" aria-hidden="true"><relay-icon name="house" /></span>
            <span class="hl-title">
              <span class="truncate">{{ item.account.name }}</span>
              <small class="muted">{{ subtitle(item, detail) }}</small>
            </span>
          </h2>
          <a class="link" [routerLink]="['/loans', item.account.id]">Ver hipoteca <relay-icon name="arrow-right" /></a>
        </header>

        <div class="hl-grid">
          <div class="hl-panel hl-debt">
            @if (item.summary.repaid_ratio !== null) {
              <div class="hl-ring" [style.--repaid]="repaid(item) + '%'" role="img" [attr.aria-label]="repaid(item) + ' % amortizado'">
                <div><strong>{{ repaid(item) }} %</strong><span>amortizado</span></div>
              </div>
            }
            <div class="hl-debt-text">
              <span class="label">Capital pendiente</span>
              <span class="hero-value privacy-sensitive">{{ money(item.summary.current_debt) }}</span>
              @if (item.summary.original_principal) {
                <span class="muted small privacy-sensitive">de {{ money(item.summary.original_principal) }} iniciales</span>
              }
              @if (item.summary.principal_repaid) {
                <dl class="hl-paid">
                  <div><dt><span class="loan-dot loan-dot--principal"></span>Amortizado</dt>
                    <dd class="privacy-sensitive">{{ money(item.summary.principal_repaid) }}</dd></div>
                  <div><dt><span class="loan-dot loan-dot--interest"></span>Intereses pagados</dt>
                    <dd class="privacy-sensitive">{{ money(item.summary.interest_paid) }}</dd></div>
                </dl>
              }
            </div>
          </div>

          <div class="hl-panel">
            <span class="label">Próxima cuota@if (instalment?.number ?? item.summary.next_payment_number; as number) { · nº {{ number }}}</span>
            <span class="hl-figure privacy-sensitive">{{ money(instalment?.total ?? item.summary.payment) }}</span>
            @if (instalment?.date ?? item.summary.next_payment_date; as when) {
              <span class="hl-when"><relay-icon name="calendar-clock" />{{ date(when) }} · {{ countdown(when) }}</span>
            }
            @if (instalment) {
              <div class="loan-split" aria-hidden="true">
                <span class="principal" [style.width.%]="instalment.ratios.principal * 100"></span>
                <span class="interest" [style.width.%]="instalment.ratios.interest * 100"></span>
                <span class="insurance" [style.width.%]="instalment.ratios.insurance * 100"></span>
              </div>
              <dl class="hl-split">
                <div><dt><span class="loan-dot loan-dot--principal"></span>Capital</dt>
                  <dd class="privacy-sensitive">{{ money(instalment.principal) }} <span class="muted">{{ share(instalment.ratios.principal) }}</span></dd></div>
                <div><dt><span class="loan-dot loan-dot--interest"></span>Intereses</dt>
                  <dd class="privacy-sensitive">{{ money(instalment.interest) }} <span class="muted">{{ share(instalment.ratios.interest) }}</span></dd></div>
                @if (instalment.ratios.insurance > 0) {
                  <div><dt><span class="loan-dot loan-dot--insurance"></span>Seguro</dt>
                    <dd class="privacy-sensitive">{{ money(instalment.insurance) }} <span class="muted">{{ share(instalment.ratios.insurance) }}</span></dd></div>
                }
              </dl>
            } @else if (detail === undefined) {
              <span class="skeleton skeleton-line">&nbsp;</span>
            }
          </div>

          <div class="hl-panel">
            <span class="label">Tipo actual@if (rateType(item, detail); as type) { · {{ type }}}</span>
            <span class="hl-figure">{{ percent(detail?.rate?.current_rate ?? item.summary.current_rate) }}</span>
            @if (next) {
              <span class="hl-revision" [attr.data-tone]="revisionTone(item, next.rate)">
                <relay-icon [name]="revisionIcon(item, next.rate)" />
                <span>Revisión el {{ date(next.effective_on) }}: <strong>{{ percent(next.rate) }}</strong>
                  @if (next.new_payment) { · cuota <strong class="privacy-sensitive">{{ money(next.new_payment) }}</strong> }</span>
              </span>
            } @else if (detail === undefined) {
              <span class="skeleton skeleton-line">&nbsp;</span>
            }
            @if (detail?.rate?.index; as index) {
              @if (index.latest; as latest) {
                <span class="hl-index">
                  <span class="hl-index-name">{{ indexLabel(index.key, index.name) }} · {{ month(latest.month) }}</span>
                  <strong>{{ percent(latest.value) }}</strong>
                  @if (trend(index.history).length > 1) { <relay-sparkline [points]="trend(index.history)" /> }
                </span>
              }
            }
          </div>
        </div>

        <dl class="hl-facts">
          @if (item.summary.remaining_months !== null) {
            <div><dt>Quedan</dt><dd>{{ months(item.summary.remaining_months) }}</dd>
              <span class="muted small">{{ item.summary.remaining_months === 1 ? '1 cuota' : item.summary.remaining_months + ' cuotas' }}</span></div>
          }
          @if (detail?.schedule?.projected_payoff_date ?? item.summary.payoff_date; as payoff) {
            <div><dt>Fin previsto</dt><dd>{{ date(payoff) }}</dd>
              @if (item.summary.term_months) { <span class="muted small">Plazo de {{ months(item.summary.term_months) }}</span> }</div>
          }
          @if (detail?.schedule?.remaining_interest; as remaining) {
            <div><dt>Intereses por pagar</dt><dd class="privacy-sensitive">{{ money(remaining) }}</dd>
              <span class="muted small">Con el tipo previsto</span></div>
          }
          @if (detail?.terms?.total_cost; as cost) {
            <div><dt>Coste total</dt><dd class="privacy-sensitive">{{ money(cost) }}</dd>
              <span class="muted small">Según el cuadro de amortización</span></div>
          }
        </dl>
      </section>
    }
  `,
  styles: `
    :host { display: block; container-type: inline-size; }
    .hl .card-header h2 { min-width: 0; }
    .hl-badge { display: grid; place-items: center; flex-shrink: 0; width: 32px; height: 32px; border-radius: 10px;
      color: var(--color-success); background-color: color-mix(in oklab, var(--color-success) 14%, transparent); }
    .hl-badge .icon { width: 16px; height: 16px; }
    .hl-title { display: flex; flex-direction: column; min-width: 0; line-height: 1.25; }
    .hl-title small { font-size: 12px; font-weight: 400; }
    .hl-grid { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
    .hl-panel { display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 14px; border-radius: 14px;
      background-color: var(--color-surface-inset); }
    .hl-debt { flex-direction: row; align-items: center; gap: 16px; }
    .hl-ring { flex-shrink: 0; display: grid; place-items: center; width: 112px; height: 112px; border-radius: 50%;
      background: conic-gradient(var(--color-success) var(--repaid), var(--color-container) 0); }
    .hl-ring > div { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 90px; height: 90px;
      border-radius: 50%; background-color: var(--color-surface-inset); font-size: 11px; color: var(--text-secondary); text-align: center; }
    .hl-ring strong { font-size: 20px; font-weight: var(--font-weight-semibold); color: var(--text-primary); font-variant-numeric: tabular-nums; }
    .hl-debt-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .hl-debt-text .hero-value { line-height: 1.15; }
    .hl-paid { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px; font-size: 13px; }
    .hl-paid dt, .hl-split dt { color: var(--text-secondary); }
    .hl-paid dd, .hl-split dd { font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; }
    .hl-figure { font-size: 24px; font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; line-height: 1.2; }
    .hl-when { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--text-secondary); }
    .hl-when .icon { width: 14px; height: 14px; }
    .hl-panel .loan-split { margin-top: 6px; }
    .hl-split { display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
    .hl-split > div { display: flex; justify-content: space-between; gap: 8px; }
    .hl-revision { --tone: var(--text-secondary); display: flex; align-items: flex-start; gap: 6px; font-size: 13px; color: var(--text-secondary); }
    .hl-revision[data-tone='up'] { --tone: var(--color-warning); }
    .hl-revision[data-tone='down'] { --tone: var(--color-success); }
    .hl-revision .icon { flex-shrink: 0; width: 14px; height: 14px; margin-top: 2px; color: var(--tone); }
    .hl-revision strong { font-weight: var(--font-weight-medium); color: var(--text-primary); }
    .hl-index { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: auto; padding-top: 8px;
      border-top: 1px solid var(--divider); font-size: 13px; color: var(--color-blue-500); }
    .hl-index-name { flex: 1; min-width: 0; color: var(--text-secondary); }
    .hl-index strong { font-weight: var(--font-weight-medium); color: var(--text-primary); font-variant-numeric: tabular-nums; }
    .hl-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: 12px;
      padding-top: 14px; border-top: 1px solid var(--divider); }
    .hl-facts > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .hl-facts dt { font-size: 12.5px; color: var(--text-secondary); }
    .hl-facts dd { font-size: 16px; font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; }
    .hl-facts .small { font-size: 12px; }
    .skeleton-line { display: block; width: 70%; height: 14px; }
    @container (max-width: 880px) {
      .hl-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .hl-debt { grid-column: 1 / -1; }
    }
    @container (max-width: 540px) {
      .hl-grid { grid-template-columns: minmax(0, 1fr); }
      .hl-ring { width: 88px; height: 88px; }
      .hl-ring > div { width: 70px; height: 70px; }
      .hl-ring strong { font-size: 16px; }
      .hl-debt-text .hero-value { font-size: 24px; }
    }
  `,
})
export class LoanHouseholdCard {
  private readonly phase3 = inject(Phase3);
  private readonly loans = inject(Loans);
  /** The household account selected on the Hogar page. */
  readonly accountId = input.required<string>();
  private readonly all = signal<LoanListItem[]>([]);
  /** Detail per loan: undefined while loading, null when it failed. */
  protected readonly details = signal<Record<string, LoanDetail | null>>({});
  protected readonly matches = computed(() => householdLoans(this.all(), this.accountId()));
  protected readonly money = loanMoney;
  protected readonly percent = loanPercent;
  protected readonly months = monthsLabel;
  protected readonly month = monthLabel;
  protected readonly indexLabel = indexName;
  protected readonly date = shortDate;

  constructor() {
    void this.loadList();
    effect(() => {
      const loans = this.matches();
      untracked(() => {
        for (const item of loans) {
          if (!(item.account.id in this.details())) void this.loadDetail(item.account.id);
        }
      });
    });
  }

  protected repaid(item: LoanListItem): number {
    return Math.round((item.summary.repaid_ratio ?? 0) * 100);
  }

  protected share(ratio: number): string {
    return `${Math.round(ratio * 100)} %`;
  }

  protected countdown(date: string): string {
    return paymentCountdown(date);
  }

  /** «Bankinter · Hipoteca a 30 años». */
  protected subtitle(item: LoanListItem, detail: LoanDetail | null | undefined): string {
    const term = item.summary.term_months ?? detail?.terms.term_months;
    const kind = detail?.terms.mortgage === false ? 'Préstamo' : 'Hipoteca';
    return [item.account.institution_name, term ? `${kind} a ${monthsLabel(term)}` : kind].filter(Boolean).join(' · ');
  }

  protected rateType(item: LoanListItem, detail: LoanDetail | null | undefined): string | null {
    const type = detail?.terms.rate_type ?? item.summary.rate_type;
    return type ? (RATE_TYPES[type] ?? type) : null;
  }

  /** Whether the next revision raises ('up') or lowers ('down') the current rate. */
  protected revisionTone(item: LoanListItem, rate: string): 'up' | 'down' | 'same' {
    const current = Number(this.details()[item.account.id]?.rate.current_rate ?? item.summary.current_rate ?? rate);
    const delta = Number(rate) - current;
    return Math.abs(delta) < 0.0005 ? 'same' : delta > 0 ? 'up' : 'down';
  }

  protected revisionIcon(item: LoanListItem, rate: string): string {
    const tone = this.revisionTone(item, rate);
    return tone === 'up' ? 'trending-up' : tone === 'down' ? 'trending-down' : 'calendar-check';
  }

  /** The last two years of index values. */
  protected trend(history: readonly { value: string }[]): number[] {
    return history.slice(-24).map((row) => Number(row.value));
  }

  private async loadList(): Promise<void> {
    try {
      this.all.set(await this.phase3.loans());
    } catch {
      this.all.set([]);
    }
  }

  private async loadDetail(id: string): Promise<void> {
    let detail: LoanDetail | null = null;
    try {
      detail = await this.loans.detail(id);
    } catch {
      detail = null;
    }
    this.details.update((all) => ({ ...all, [id]: detail }));
  }
}
