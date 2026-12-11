import { Component, computed, input } from '@angular/core';
import { FLOW_ORDER, PAYMENT_TYPE_GROUP_LABELS, type FlowTotal, type Schedule, monthFlow } from '../../core/agenda';
import { type Agenda, type PaymentType, monthLabel } from '../../core/planning';
import { Icon } from '../../shared/icon';
import { TYPE_ICONS, TYPE_TONES, decimalMoney, totalsText } from './presentation';

const FLOW_LABELS: Record<PaymentType, string> = {
  income: 'Ingresos previstos',
  expense: 'Gastos previstos',
  transfer: PAYMENT_TYPE_GROUP_LABELS.transfer,
  household_contribution: PAYMENT_TYPE_GROUP_LABELS.household_contribution,
};

/** The month at a glance: what is left to pay, what is open or overdue and the expected flows. */
@Component({
  selector: 'relay-agenda-month-hero',
  imports: [Icon],
  template: `
    <section class="card ag-hero" aria-label="Resumen del mes">
      <div class="ag-hero-lead">
        <p class="label">Por pagar en {{ monthName() }}</p>
        @if (agenda(); as data) {
          <p class="hero-value privacy-sensitive">{{ totalsText(data.remaining_expenses) }}</p>
        } @else {
          <p class="hero-value skeleton ag-skeleton-hero">&nbsp;</p>
        }
        <div class="ag-progress">
          <span class="progress" aria-hidden="true"><span [style.width.%]="paidPercent()"></span></span>
          <p class="muted small">
            @if (expenseFlow(); as flow) {
              Pagado <span class="privacy-sensitive">{{ decimalMoney(flow.done, flow.currency) }}</span> de
              <span class="privacy-sensitive">{{ decimalMoney(flow.total, flow.currency) }}</span> en gastos del mes
            } @else if (agenda()) {
              No hay gastos programados este mes
            } @else {
              &nbsp;
            }
          </p>
        </div>
        <div class="ag-counters">
          <span class="ag-counter">
            <relay-icon name="list-checks" /><strong>{{ agenda()?.pending_count ?? '–' }}</strong> por confirmar
          </span>
          <span class="ag-counter" [class.ag-counter--overdue]="overdueCount() > 0">
            <relay-icon name="triangle-alert" /><strong>{{ agenda() ? overdueCount() : '–' }}</strong> {{ overdueCount() === 1 ? 'vencido' : 'vencidos' }}
          </span>
          <span class="ag-counter">
            <relay-icon name="calendar-clock" /><strong>{{ agenda()?.active_count ?? '–' }}</strong> {{ agenda()?.active_count === 1 ? 'programación activa' : 'programaciones activas' }}
          </span>
        </div>
      </div>
      <div class="ag-flows">
        @for (type of flowTypes; track type) {
          <div class="ag-flow" [style.--tone]="tones[type]">
            <span class="ag-flow-icon"><relay-icon [name]="icons[type]" /></span>
            <div class="ag-flow-text">
              <p class="label">{{ flowLabel(type) }}</p>
              @if (agenda()) {
                <p class="ag-flow-value privacy-sensitive" [class.amount--income]="type === 'income' && flowFor(type).length">{{ flowText(type) }}</p>
                <p class="muted small">{{ flowCaption(type) }}</p>
              } @else {
                <p class="ag-flow-value skeleton ag-skeleton-short">&nbsp;</p>
                <p class="muted small">&nbsp;</p>
              }
            </div>
          </div>
        }
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .ag-hero { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 24px; padding: 20px; }
    .ag-hero-lead { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .ag-hero-lead .hero-value { line-height: 1.15; }
    .ag-progress { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
    .ag-progress .progress > span { background-color: var(--amount-out); }
    .ag-counters { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
    .ag-counter { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 13px; color: var(--text-secondary); background-color: var(--color-surface-inset); }
    .ag-counter strong { color: var(--text-primary); font-weight: var(--font-weight-semibold); }
    .ag-counter .icon { width: 14px; height: 14px; }
    .ag-counter--overdue { color: var(--amount-out); background-color: color-mix(in oklab, var(--amount-out) 10%, transparent); }
    .ag-counter--overdue strong { color: var(--amount-out); }
    .ag-flows { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px; padding-left: 24px; border-left: 1px solid var(--border-primary); }
    .ag-flow { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 14px; border-radius: 10px; background-color: color-mix(in oklab, var(--tone) 6%, transparent); }
    .ag-flow-icon { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent); }
    .ag-flow-icon .icon { width: 16px; height: 16px; }
    .ag-flow-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .ag-flow-value { font-size: 18px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .ag-skeleton-hero { width: 11rem; height: 34px; }
    .ag-skeleton-short { width: 6rem; height: 20px; }
    @media (max-width: 1100px) {
      .ag-hero { grid-template-columns: minmax(0, 1fr); }
      .ag-flows { padding-left: 0; padding-top: 16px; border-left: 0; border-top: 1px solid var(--border-primary); }
    }
    @media (max-width: 760px) {
      .ag-flows { grid-template-columns: minmax(0, 1fr); }
      .ag-flow { flex-direction: row; align-items: center; }
    }
  `,
})
export class AgendaMonthHero {
  readonly agenda = input.required<Agenda | null>();
  readonly month = input.required<Date>();
  /** Series by id, to know each occurrence's type. */
  readonly schedules = input.required<ReadonlyMap<string, Schedule>>();
  readonly overdueCount = input.required<number>();
  protected readonly flowTypes = FLOW_ORDER;
  protected readonly tones = TYPE_TONES;
  protected readonly icons = TYPE_ICONS;
  protected readonly totalsText = totalsText;
  protected readonly decimalMoney = decimalMoney;

  protected readonly monthName = computed(() => monthLabel(this.month()).replace(/ de \d+$/, ''));
  protected readonly flow = computed(() =>
    monthFlow(this.agenda()?.data ?? [], (occurrence) => this.schedules().get(occurrence.scheduled_payment_id)?.payment_type),
  );
  /** The month's expense totals in its main currency (the one with most to pay). */
  protected readonly expenseFlow = computed<FlowTotal | null>(
    () =>
      this.flow()
        .filter((row) => row.type === 'expense')
        .sort((a, b) => b.total - a.total)[0] ?? null,
  );
  protected readonly paidPercent = computed(() => {
    const flow = this.expenseFlow();
    return flow && flow.total > 0 ? Math.min(100, (flow.done / flow.total) * 100) : 0;
  });

  protected flowLabel(value: PaymentType): string {
    return FLOW_LABELS[value];
  }

  protected flowFor(type: PaymentType): FlowTotal[] {
    return this.flow().filter((row) => row.type === type);
  }

  protected flowText(type: PaymentType): string {
    const rows = this.flowFor(type);
    if (!rows.length) return '—';
    return rows.map((row) => decimalMoney(row.total, row.currency, type === 'income')).join(' + ');
  }

  protected flowCaption(type: PaymentType): string {
    const rows = this.flowFor(type);
    const count = rows.reduce((sum, row) => sum + row.count, 0);
    const open = rows.reduce((sum, row) => sum + row.open, 0);
    if (!count) return 'Nada programado';
    const done = count - open;
    return `${count} ${count === 1 ? 'movimiento' : 'movimientos'} · ${open ? `${open} por confirmar` : 'todos hechos'}${open && done ? ` · ${done} hechos` : ''}`;
  }
}
