import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { shortDate } from '../../core/format';
import { type LoanDetail, Loans, loanMoney, loanPercent } from '../../core/loans';
import { Icon } from '../../shared/icon';
import { LoanContract, LoanPrepayments } from './loan-contract';
import { LoanOverview } from './loan-overview';
import { LoanRates } from './loan-rates';
import { LoanSchedule } from './loan-schedule';
import { LoanSimulator } from './loan-simulator';
import { LoanTermsDialog } from './loan-terms-form';
import { TabIndicator } from '../../shared/tab-indicator';

export type LoanTab = 'overview' | 'schedule' | 'rates' | 'prepayments' | 'simulator' | 'contract';

export const LOAN_TABS: { value: LoanTab; label: string }[] = [
  { value: 'overview', label: 'Resumen' },
  { value: 'schedule', label: 'Cuadro de amortización' },
  { value: 'rates', label: 'Tipos de interés' },
  { value: 'prepayments', label: 'Amortizaciones' },
  { value: 'simulator', label: 'Simulador' },
  { value: 'contract', label: 'Contrato' },
];

/**
 * The classic loan view in Relay web, with its forms: the terms, rate
 * periods, bonuses, revisions, index values, prepayments and the instalment
 * series, for a user with owner or full-control permission. A contract-managed
 * loan stays closed: its account only takes the loan's own movements.
 */
@Component({
  selector: 'relay-loan-detail',
  host: { class: 'motion-children' },
  imports: [RouterLink, Icon, LoanOverview, LoanSchedule, LoanRates, LoanPrepayments, LoanContract, LoanSimulator, LoanTermsDialog, TabIndicator],
  template: `
    @if (!embedded()) {
      <a routerLink="/loans" [queryParams]="{ all: 1 }" class="back-link"><relay-icon name="arrow-left" />Préstamos</a>
    }

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    @if (!embedded()) {
      <header class="page-header">
        <div>
          <p class="eyebrow">{{ loan()?.account?.institution_name || (loan()?.terms?.mortgage ? 'Hipoteca' : 'Préstamo') }}</p>
          @if (loan(); as data) {
            <h1>{{ data.account.name }}</h1>
          } @else {
            <p class="skeleton skeleton-title">&nbsp;</p>
          }
        </div>
        <div class="ld-actions">
          <a class="button button--outline" [routerLink]="['/accounts', id()]">Movimientos</a>
          @if (loan()?.can_edit) {
            <button type="button" class="button button--outline" (click)="editing.set(true)"><relay-icon name="pencil-line" />Editar condiciones</button>
          }
        </div>
      </header>
    }

    @if (embedded()) {
      <a class="link ld-full" [routerLink]="['/loans', id()]">Abrir la página del préstamo <relay-icon name="arrow-right" /></a>
    }

    @if (loan(); as data) {
      <div class="ld-strip">
        <div><span class="label">Deuda</span><strong class="privacy-sensitive">{{ money(data.summary.current_debt) }}</strong></div>
        <div><span class="label">Cuota</span><strong class="privacy-sensitive">{{ money(data.summary.payment) }}</strong></div>
        <div><span class="label">Tipo</span><strong>{{ percent(data.rate.current_rate) }}</strong></div>
        <div>
          <span class="label">{{ data.rate.next_revision ? 'Próxima revisión' : 'Próxima cuota' }}</span>
          <strong>{{ nextLabel() }}</strong>
        </div>
      </div>
    } @else if (!error()) {
      <p class="skeleton ld-strip-skeleton">&nbsp;</p>
    }

    <div class="tabs loan-tabs" role="tablist" aria-label="Secciones del préstamo" relayTabIndicator>
      @for (option of tabs; track option.value) {
        <button type="button" role="tab" class="tab" [class.active]="active() === option.value" [attr.aria-selected]="active() === option.value"
          (click)="select(option.value)">{{ option.label }}</button>
      }
    </div>

    @if (loan(); as data) {
      @switch (active()) {
        @case ('schedule') { <relay-loan-schedule [loan]="data" /> }
        @case ('rates') { <relay-loan-rates [loan]="data" (changed)="refresh()" /> }
        @case ('prepayments') { <relay-loan-prepayments [loan]="data" (changed)="refresh()" /> }
        @case ('simulator') { <relay-loan-simulator [loan]="data" /> }
        @case ('contract') { <relay-loan-contract [loan]="data" [version]="version()" (changed)="refresh()" /> }
        @default { <relay-loan-overview [loan]="data" [version]="version()" /> }
      }
      @if (editing()) {
        <relay-loan-terms-dialog animate.leave="motion-dialog-leave" [loan]="data" (saved)="termsSaved($event)" (closed)="editing.set(false)" />
      }
    } @else if (!error()) {
      <div class="ld-skeleton">
        <p class="skeleton loan-skeleton-hero">&nbsp;</p>
        <p class="skeleton loan-skeleton-hero">&nbsp;</p>
      </div>
      <p class="skeleton chart-skeleton">&nbsp;</p>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    .page-header, .tabs, .back-link { margin-bottom: 0; }
    .ld-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .ld-full { align-self: flex-end; }
    .ld-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .ld-strip > div { display: flex; flex-direction: column; gap: 2px; padding: 10px 14px; border-radius: var(--radius-xl);
      background-color: var(--color-container); box-shadow: var(--shadow-border-xs); min-width: 0; }
    .ld-strip strong { font-size: 18px; font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ld-strip-skeleton { height: 64px; }
    .ld-skeleton { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 16px; }
    @media (max-width: 760px) {
      .ld-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .ld-strip-skeleton { height: 136px; }
      .ld-skeleton { grid-template-columns: minmax(0, 1fr); }
    }
  `,
})
export class LoanDetailPage {
  private readonly loans = inject(Loans);
  private readonly router = inject(Router);
  readonly id = input.required<string>();
  /** Inside the account page: no back link or header, and the tab is not kept in the URL. */
  readonly embedded = input(false);
  /** ?tab= on the routed page. */
  readonly tab = input<string | undefined>(undefined);
  protected readonly tabs = LOAN_TABS;
  protected readonly loan = signal<LoanDetail | null>(null);
  protected readonly error = signal<string | null>(null);
  private readonly chosen = signal<LoanTab | null>(null);
  protected readonly money = loanMoney;
  protected readonly percent = loanPercent;
  protected readonly editing = signal(false);
  /** Bumped on every reload after a write, for the parts that fetch on their own (chart, interest). */
  protected readonly version = signal(0);
  protected readonly active = computed<LoanTab>(() => {
    const value = this.chosen() ?? this.tab();
    return LOAN_TABS.some((option) => option.value === value) ? (value as LoanTab) : 'overview';
  });

  protected readonly nextLabel = computed(() => {
    const data = this.loan();
    if (!data) return '';
    const next = data.rate.next_revision;
    if (next) return `${shortDate(next.effective_on)} · ${loanPercent(next.rate)}`;
    return data.summary.next_payment_date ? shortDate(data.summary.next_payment_date) : '—';
  });

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected select(tab: LoanTab): void {
    this.chosen.set(tab);
    if (!this.embedded()) {
      void this.router.navigate([], { queryParams: { tab: tab === 'overview' ? null : tab }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  /** A write went through: reload in place, keeping the current figures on screen meanwhile. */
  protected refresh(): void {
    void this.load(this.id(), true);
  }

  protected termsSaved(loan: LoanDetail): void {
    this.editing.set(false);
    this.loan.set(loan);
    this.version.update((value) => value + 1);
  }

  private async load(id: string, keep = false): Promise<void> {
    if (!keep) this.loan.set(null);
    this.error.set(null);
    try {
      const loan = await this.loans.detail(id);
      if (id === this.id()) {
        this.loan.set(loan);
        if (keep) this.version.update((value) => value + 1);
      }
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
