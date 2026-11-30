import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { formatMoney, minorUnits, shortDate } from '../core/format';
import { type LoanDetail, type LoanListItem, Phase3 } from '../core/phase3';
import { type MoneyAmount, toCents } from '../core/planning';
import { Icon } from '../shared/icon';

function money(value: MoneyAmount | null | undefined): string {
  if (!value) return '—';
  return formatMoney(toCents(value.amount, minorUnits(value.currency)), value.currency);
}

function percent(value: string | null): string {
  if (value === null) return '—';
  return `${Number(value).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 3 })} %`;
}

const RATE_TYPES: Record<string, string> = { fixed: 'Fijo', variable: 'Variable', mixed: 'Mixto' };
const REVISION_STATUS: Record<string, string> = {
  projected: 'Prevista',
  pending: 'Pendiente',
  calculated: 'Calculada',
  confirmed: 'Confirmada',
};

@Component({
  selector: 'relay-loans',
  imports: [RouterLink, Icon],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Hipotecas y préstamos</p>
        <h1>Préstamos</h1>
      </div>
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
  `,
})
export class LoansPage {
  private readonly phase3 = inject(Phase3);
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

  private async load(): Promise<void> {
    try {
      this.loans.set(await this.phase3.loans());
    } catch (err) {
      this.error.set(errorMessage(err));
      this.loans.set([]);
    }
  }
}

/** Read-only loan contract: changes are made as code (Loan::ContractWrites) or in classic Relay. */
@Component({
  selector: 'relay-loan-detail',
  imports: [RouterLink, Icon],
  template: `
    <a routerLink="/loans" class="back-link"><relay-icon name="arrow-left" />Préstamos</a>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    @if (loan(); as data) {
      <header class="page-header">
        <div>
          <p class="eyebrow">{{ data.account.institution_name || 'Préstamo' }}</p>
          <h1>{{ data.account.name }}</h1>
        </div>
        <a class="button button--secondary" [href]="classic()">Abrir en Relay clásico <relay-icon name="external" /></a>
      </header>

      <section class="hero card">
        <p class="label">Deuda pendiente</p>
        <p class="hero-value">{{ money(data.summary.current_debt) }}</p>
        <div class="progress" role="progressbar" [attr.aria-valuenow]="repaid()" aria-valuemin="0" aria-valuemax="100">
          <span [style.width.%]="repaid()"></span>
        </div>
        <div class="hero-split hero-split--wide">
          <div><p class="label">Capital inicial</p><p class="figure">{{ money(data.summary.original_principal) }}</p></div>
          <div><p class="label">Amortizado</p><p class="figure figure--positive">{{ money(data.summary.principal_repaid) }}</p></div>
          <div><p class="label">Intereses pagados</p><p class="figure">{{ money(data.summary.interest_paid) }}</p></div>
          <div><p class="label">Plazo restante</p><p class="figure">{{ remaining() }}</p></div>
        </div>
      </section>

      <div class="grid-2">
        <section class="card">
          <header class="card-header"><h2>Próxima cuota</h2></header>
          @if (data.current_instalment; as instalment) {
            <p class="goal-amounts"><strong>{{ money(instalment.total) }}</strong><span class="muted">el {{ date(instalment.date) }} (nº {{ instalment.number }})</span></p>
            <div class="category-bars">
              <div class="category-bar"><span class="category-name">Capital</span><span class="category-amount">{{ money(instalment.principal) }}</span></div>
              <div class="category-bar"><span class="category-name">Intereses</span><span class="category-amount">{{ money(instalment.interest) }}</span></div>
              @if (Number(instalment.insurance.amount) > 0) {
                <div class="category-bar"><span class="category-name">Seguros</span><span class="category-amount">{{ money(instalment.insurance) }}</span></div>
              }
            </div>
          } @else {
            <p class="muted">No hay cuotas pendientes.</p>
          }
        </section>

        <section class="card">
          <header class="card-header"><h2>Tipo de interés</h2><span class="badge">{{ percent(data.rate.current_rate) }}</span></header>
          @if (data.rate.next_revision; as next) {
            <p>
              Próxima revisión el <strong>{{ date(next.effective_on) }}</strong>: {{ percent(next.rate) }}
              ({{ revisionStatus(next.status) }})
              @if (next.new_payment) {
                · nueva cuota {{ money(next.new_payment) }}
              }
            </p>
          }
          @if (data.rate.revisions.length) {
            <div class="category-bars">
              @for (revision of recentRevisions(); track revision.effective_on) {
                <div class="category-bar">
                  <span class="category-name">{{ date(revision.effective_on) }} · {{ revisionStatus(revision.status) }}</span>
                  <span class="category-amount">{{ percent(revision.rate) }}</span>
                </div>
              }
            </div>
          } @else {
            <p class="muted">Tipo {{ data.summary.rate_type === 'fixed' ? 'fijo' : 'sin revisiones registradas' }}.</p>
          }
        </section>
      </div>

      @if (data.schedule; as schedule) {
        <section class="card">
          <header class="card-header">
            <h2>Cuadro de amortización</h2>
            <span class="muted small">Fin previsto {{ schedule.projected_payoff_date ? date(schedule.projected_payoff_date) : '—' }}</span>
          </header>
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr><th>Nº</th><th>Fecha</th><th>Cuota</th><th>Capital</th><th>Intereses</th><th>Pendiente</th></tr>
              </thead>
              <tbody>
                @for (payment of visiblePayments(); track payment.number) {
                  <tr [class.past]="payment.past">
                    <td>{{ payment.number }}</td>
                    <td>{{ date(payment.date) }}</td>
                    <td>{{ amount(payment.payment, schedule.currency) }}</td>
                    <td>{{ amount(payment.principal, schedule.currency) }}</td>
                    <td>{{ amount(payment.interest, schedule.currency) }}</td>
                    <td>{{ amount(payment.ending_balance, schedule.currency) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (!showAll() && schedule.payments.length > visiblePayments().length) {
            <button type="button" class="button button--secondary" (click)="showAll.set(true)">
              Ver las {{ schedule.payments.length }} cuotas
            </button>
          }
        </section>
      }
    } @else if (!error()) {
      <p class="skeleton skeleton-title">&nbsp;</p>
      <p class="skeleton chart-skeleton">&nbsp;</p>
    }
  `,
})
export class LoanDetailPage {
  private readonly phase3 = inject(Phase3);
  readonly id = input.required<string>();
  protected readonly loan = signal<LoanDetail | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly showAll = signal(false);
  protected readonly money = money;
  protected readonly percent = percent;
  protected readonly date = shortDate;
  protected readonly Number = Number;
  protected readonly classic = computed(() => classicUrl(`/accounts/${this.id()}`));
  protected readonly repaid = computed(() => Math.round((this.loan()?.summary.repaid_ratio ?? 0) * 100));
  protected readonly remaining = computed(() => {
    const months = this.loan()?.summary.remaining_months;
    if (months === null || months === undefined) return '—';
    const years = Math.floor(months / 12);
    return years ? `${years} a ${months % 12} m` : `${months} meses`;
  });
  protected readonly recentRevisions = computed(() => [...(this.loan()?.rate.revisions ?? [])].reverse().slice(0, 6));

  /** A year around today unless the whole schedule was requested. */
  protected readonly visiblePayments = computed(() => {
    const payments = this.loan()?.schedule?.payments ?? [];
    if (this.showAll()) return payments;
    const next = payments.findIndex((payment) => !payment.past);
    const start = Math.max(0, (next === -1 ? payments.length : next) - 3);
    return payments.slice(start, start + 15);
  });

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected amount(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency);
  }

  protected revisionStatus(value: string): string {
    return REVISION_STATUS[value] ?? value;
  }

  private async load(id: string): Promise<void> {
    this.loan.set(null);
    this.error.set(null);
    try {
      this.loan.set(await this.phase3.loan(id));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
