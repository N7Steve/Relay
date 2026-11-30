import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { Finance } from '../core/finance';
import { dayLabel, formatMoney, isoDate, minorUnits } from '../core/format';
import {
  type Agenda,
  type AgendaOccurrence,
  FREQUENCY_LABELS,
  OCCURRENCE_LABELS,
  Planning,
  type ScheduledPayment,
  isOpen,
  monthStart,
  toCents,
} from '../core/planning';
import { Icon } from '../shared/icon';
import { MonthSwitcher } from '../shared/month-switcher';

interface Row {
  occurrence: AgendaOccurrence;
  payment: ScheduledPayment | undefined;
  overdue: boolean;
  key: string;
}

@Component({
  selector: 'relay-agenda',
  imports: [Icon, MonthSwitcher],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Pagos e ingresos programados</p>
        <h1>Agenda</h1>
      </div>
      <a class="button button--secondary" [href]="classic">Gestionar programaciones <relay-icon name="external" /></a>
    </header>

    <relay-month-switcher [month]="month()" (monthChange)="month.set($event)" />

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    <div class="stats">
      <section class="card stat">
        <p class="label">Pendientes este mes</p>
        <p class="figure">{{ agenda()?.pending_count ?? '—' }}</p>
      </section>
      <section class="card stat">
        <p class="label">Gastos por pagar</p>
        <p class="figure">{{ totals(agenda()?.remaining_expenses) }}</p>
      </section>
      <section class="card stat">
        <p class="label">Gasto recurrente mensual</p>
        <p class="figure">{{ totals(agenda()?.recurring_monthly_expenses) }}</p>
      </section>
    </div>

    <section class="card card--flush">
      @if (!agenda()) {
        @for (row of [1, 2, 3, 4]; track row) {
          <p class="skeleton skeleton-row">&nbsp;</p>
        }
      }
      @for (group of groups(); track group.date) {
        <div class="day">
          <h3 class="day-header"><span>{{ label(group.date) }}</span></h3>
          @for (row of group.rows; track row.key) {
            <div class="tx-row agenda-row" [class.agenda-row--done]="!open(row)">
              <span class="tx-icon" [class.tx-icon--income]="row.payment?.payment_type === 'income'" aria-hidden="true">
                <relay-icon [name]="row.payment?.payment_type === 'transfer' ? 'arrow-right' : 'calendar'" />
              </span>
              <span class="tx-main">
                <strong>{{ row.payment?.title ?? 'Programación' }}</strong>
                <small>
                  {{ accountName(row.payment?.account_id) }}
                  @if (row.payment) {
                    · {{ frequency(row.payment.frequency) }}
                  }
                  <span class="status" [attr.data-status]="row.overdue ? 'overdue' : row.occurrence.status">
                    {{ row.overdue ? 'Vencido' : statusLabel(row) }}
                  </span>
                </small>
              </span>
              <span class="agenda-side">
                <span class="amount" [class.amount--income]="row.payment?.payment_type === 'income'">
                  {{ amount(row) }}
                </span>
                @if (open(row) && row.payment) {
                  <span class="row-actions">
                    <button type="button" class="button button--secondary button--small" [disabled]="busy() === row.key"
                      (click)="act(row, 'skip')">Omitir</button>
                    <button type="button" class="button button--primary button--small" [disabled]="busy() === row.key"
                      (click)="act(row, 'confirm')">Confirmar</button>
                  </span>
                }
              </span>
            </div>
          }
        </div>
      } @empty {
        @if (agenda()) {
          <p class="empty-list muted">No hay movimientos programados este mes.</p>
        }
      }
    </section>
  `,
})
export class AgendaPage {
  private readonly planning = inject(Planning);
  private readonly finance = inject(Finance);
  protected readonly month = signal(monthStart(new Date()));
  protected readonly agenda = signal<Agenda | null>(null);
  private readonly payments = signal<Map<string, ScheduledPayment>>(new Map());
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly classic = classicUrl('/scheduled_payments');
  protected readonly label = (date: string) => dayLabel(date);
  protected readonly frequency = (value: string) => FREQUENCY_LABELS[value] ?? value;
  private readonly today = isoDate(new Date());

  protected readonly groups = computed(() => {
    const groups: { date: string; rows: Row[] }[] = [];
    for (const occurrence of this.agenda()?.data ?? []) {
      const row: Row = {
        occurrence,
        payment: this.payments().get(occurrence.scheduled_payment_id),
        overdue: isOpen(occurrence.status) && occurrence.scheduled_date < this.today,
        key: `${occurrence.scheduled_payment_id}:${occurrence.scheduled_date}`,
      };
      const last = groups.at(-1);
      if (last?.date === occurrence.scheduled_date) last.rows.push(row);
      else groups.push({ date: occurrence.scheduled_date, rows: [row] });
    }
    return groups;
  });

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    void this.loadPayments();
    effect(() => {
      const month = this.month();
      untracked(() => void this.load(month));
    });
  }

  protected open(row: Row): boolean {
    return isOpen(row.occurrence.status);
  }

  protected statusLabel(row: Row): string {
    return OCCURRENCE_LABELS[row.occurrence.status] ?? row.occurrence.status;
  }

  protected accountName(id: string | undefined): string {
    return this.finance.accounts()?.find((account) => account.id === id)?.name ?? '';
  }

  protected amount(row: Row): string {
    const { amount, currency } = row.occurrence;
    const cents = toCents(amount, minorUnits(currency));
    const sign = row.payment?.payment_type === 'income' ? 1 : row.payment?.payment_type === 'transfer' ? 0 : -1;
    return formatMoney(sign ? sign * Math.abs(cents) : Math.abs(cents), currency, { sign: sign !== 0 });
  }

  protected totals(values: { amount: string; currency: string }[] | undefined): string {
    if (!values) return '—';
    return values.map((value) => formatMoney(toCents(value.amount, minorUnits(value.currency)), value.currency)).join(' + ');
  }

  protected async act(row: Row, action: 'confirm' | 'skip'): Promise<void> {
    this.busy.set(row.key);
    this.error.set(null);
    try {
      const { scheduled_payment_id: id, scheduled_date: date } = row.occurrence;
      if (action === 'confirm') await this.planning.confirmOccurrence(id, date);
      else await this.planning.skipOccurrence(id, date);
      await this.load(this.month());
      if (action === 'confirm') void this.finance.refresh();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(null);
    }
  }

  private requested = 0;

  private async load(month: Date): Promise<void> {
    const request = ++this.requested;
    this.error.set(null);
    try {
      const agenda = await this.planning.agenda(month);
      if (request === this.requested) this.agenda.set(agenda);
    } catch (err) {
      if (request === this.requested) this.error.set(errorMessage(err));
    }
  }

  private async loadPayments(): Promise<void> {
    try {
      const payments = await this.planning.scheduledPayments();
      this.payments.set(new Map(payments.map((payment) => [payment.id, payment])));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
