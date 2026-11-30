import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { shortDate } from '../../core/format';
import { type LoanDetail, Loans, indexName, loanMoney, loanPercent, monthLabel } from '../../core/loans';
import { type LoanListItem, Phase3 } from '../../core/phase3';
import { Icon } from '../../shared/icon';
import { Sparkline } from '../../shared/sparkline';

/** Loans tied to a household account: the account itself, or the loans it pays; exported for tests. */
export function householdLoans(loans: readonly LoanListItem[], accountId: string): LoanListItem[] {
  return loans.filter((item) => item.account.id === accountId || item.summary.paying_account_id === accountId);
}

/** Mortgage summary for the Hogar page: debt, instalment, rate, next revision and the Euribor it will take. */
@Component({
  selector: 'relay-loan-household-card',
  imports: [RouterLink, Icon, Sparkline],
  template: `
    @for (item of matches(); track item.account.id) {
      @let detail = details()[item.account.id];
      <section class="card">
        <header class="card-header">
          <h2><relay-icon name="house" />{{ item.account.name }}</h2>
          <a class="link" [routerLink]="['/loans', item.account.id]">Ver hipoteca <relay-icon name="arrow-right" /></a>
        </header>
        <div class="loan-grid">
          <div class="loan-tile"><span class="label">Deuda pendiente</span><span class="figure privacy-sensitive">{{ money(item.summary.current_debt) }}</span>
            <span class="hint">{{ repaid(item) }} % amortizado</span></div>
          <div class="loan-tile"><span class="label">Cuota</span><span class="figure privacy-sensitive">{{ money(item.summary.payment) }}</span>
            @if (item.summary.next_payment_date) { <span class="hint">{{ date(item.summary.next_payment_date) }}</span> }</div>
          <div class="loan-tile"><span class="label">Tipo actual</span><span class="figure">{{ percent(item.summary.current_rate) }}</span></div>
          @if (detail === undefined) {
            <div class="loan-tile"><span class="skeleton skeleton-line">&nbsp;</span><span class="skeleton skeleton-line">&nbsp;</span></div>
          } @else if (detail?.rate?.next_revision; as next) {
            <div class="loan-tile">
              <span class="label">Revisión {{ date(next.effective_on) }}</span>
              <span class="figure">{{ percent(next.rate) }}</span>
              @if (next.new_payment) { <span class="hint privacy-sensitive">Cuota estimada {{ money(next.new_payment) }}</span> }
            </div>
          }
          @if (detail?.rate?.index?.latest; as latest) {
            <div class="loan-tile hc-index">
              <span class="label">{{ indexLabel(detail!.rate.index!.key, detail!.rate.index!.name) }} · {{ month(latest.month) }}</span>
              <span class="hc-figure"><span class="figure">{{ percent(latest.value) }}</span>
                @if (trend(detail!).length > 1) { <relay-sparkline [points]="trend(detail!)" /> }</span>
              <span class="hint">Previsión: se mantiene en {{ percent(latest.value) }}</span>
            </div>
          }
        </div>
      </section>
    }
  `,
  styles: `
    .card-header h2 .icon { width: 16px; height: 16px; color: var(--text-secondary); }
    .hc-figure { display: flex; align-items: center; gap: 8px; color: var(--color-blue-500); }
    .hc-figure .figure { color: var(--text-primary); }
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

  /** The last two years of index values. */
  protected trend(detail: LoanDetail): number[] {
    return (detail.rate.index?.history ?? []).slice(-24).map((row) => Number(row.value));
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
