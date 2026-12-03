import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import { shortDate } from '../core/format';
import { type LoanDetail, RATE_TYPES, loanMoney as money, loanPercent as percent } from '../core/loans';
import { type LoanListItem, Phase3 } from '../core/phase3';
import { Icon } from '../shared/icon';
import { LoanTermsDialog } from './loans/loan-terms-form';

@Component({
  selector: 'relay-loans',
  imports: [RouterLink, Icon, LoanTermsDialog],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Hipotecas y préstamos</p>
        <h1>Préstamos</h1>
      </div>
      <button type="button" class="button button--primary" (click)="creating.set(true)"><relay-icon name="plus" />Nuevo préstamo</button>
    </header>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    <div class="goal-grid">
      @for (item of loans(); track item.account.id) {
        <a class="card goal loan-card" [routerLink]="['/loans', item.account.id]">
          <header class="card-header">
            <h3>{{ item.account.name }}</h3>
            <span class="badge">{{ rateType(item.summary.rate_type) }} · {{ percent(item.summary.current_rate) }}</span>
          </header>
          <p class="goal-amounts">
            <strong>{{ money(item.summary.current_debt) }}</strong>
            <span class="muted">pendientes</span>
          </p>
          <div class="progress" role="progressbar" [attr.aria-valuenow]="repaid(item)" aria-valuemin="0" aria-valuemax="100">
            <span [style.width.%]="repaid(item)"></span>
          </div>
          <p class="muted small">
            {{ repaid(item) }} % amortizado
            @if (item.summary.next_payment_date) {
              · próxima cuota {{ money(item.summary.payment) }} el {{ date(item.summary.next_payment_date) }}
            }
          </p>
        </a>
      } @empty {
        @if (loans() === null) {
          @for (card of [1, 2]; track card) {
            <p class="skeleton goal-skeleton">&nbsp;</p>
          }
        } @else {
          <section class="card empty-state">
            <span class="empty-icon"><relay-icon name="wallet" /></span>
            <h2>No tienes préstamos</h2>
          </section>
        }
      }
    </div>

    @if (creating()) {
      <relay-loan-terms-dialog animate.leave="motion-dialog-leave" (saved)="created($event)" (closed)="creating.set(false)" />
    }
  `,
})
export class LoansPage {
  private readonly phase3 = inject(Phase3);
  private readonly router = inject(Router);
  /** ?all=1 (the loan page's way back) keeps the list even with a single loan. */
  private readonly showAll = inject(ActivatedRoute).snapshot.queryParamMap.has('all');
  protected readonly creating = signal(false);
  protected readonly loans = signal<LoanListItem[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly money = money;
  protected readonly percent = percent;
  protected readonly date = shortDate;

  constructor() {
    void this.load();
  }

  protected rateType(value: string | null): string {
    return RATE_TYPES[value ?? ''] ?? 'Tipo';
  }

  protected repaid(item: LoanListItem): number {
    return Math.round((item.summary.repaid_ratio ?? 0) * 100);
  }

  /** A new loan: straight to its page, where its rate periods and instalment are set up. */
  protected created(loan: LoanDetail): void {
    this.creating.set(false);
    void this.router.navigate(['/loans', loan.account.id], { queryParams: { tab: 'rates' } });
  }

  private async load(): Promise<void> {
    try {
      const loans = await this.phase3.loans();
      // A single loan: straight to it.
      if (loans.length === 1 && !this.showAll) {
        void this.router.navigate(['/loans', loans[0].account.id], { replaceUrl: true });
        return;
      }
      this.loans.set(loans);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.loans.set([]);
    }
  }
}

export { LoanDetailPage } from './loans/loan-detail';
