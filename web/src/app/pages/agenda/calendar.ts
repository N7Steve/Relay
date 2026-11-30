import { Component, input, output } from '@angular/core';
import type { CalendarDay } from '../../core/agenda';

export interface CalendarChip {
  key: string;
  title: string;
  amount: string;
  tone: string;
  done: boolean;
  overdue: boolean;
  skipped: boolean;
}

const WEEKDAYS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const dayFormat = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

/** Month grid with the occurrences of each day (classic scheduled_payments/_calendar). */
@Component({
  selector: 'relay-agenda-calendar',
  template: `
    <section class="card cal">
      <div class="grid" role="grid" aria-label="Calendario de la agenda">
        @for (name of weekdays; track name) {
          <span class="weekday" role="columnheader">{{ name }}</span>
        }
        @for (day of days(); track day.date) {
          <button type="button" class="cell" role="gridcell" [class.out]="!day.inMonth" [class.today]="day.date === today()"
            [class.selected]="day.date === selected()" [disabled]="!day.inMonth" [attr.aria-label]="label(day.date)"
            (click)="daySelect.emit(selected() === day.date ? null : day.date)">
            <span class="day">{{ day.day }}</span>
            @if (day.inMonth) {
              @for (chip of (chips().get(day.date) ?? []).slice(0, 3); track chip.key) {
                <span class="cal-chip" [style.--tone]="chip.tone" [class.done]="chip.done" [class.overdue]="chip.overdue" [class.skipped]="chip.skipped">
                  <span class="truncate">{{ chip.title }}</span>
                  <span class="chip-amount privacy-sensitive">{{ chip.amount }}</span>
                </span>
              }
              @if ((chips().get(day.date)?.length ?? 0) > 3) {
                <span class="more">+{{ chips().get(day.date)!.length - 3 }} más</span>
              }
            }
          </button>
        }
      </div>
      <p class="cal-legend muted small">
        <span class="item" style="--tone: var(--amount-out)">Gastos</span>
        <span class="item" style="--tone: var(--amount-in)">Ingresos</span>
        <span class="item" style="--tone: var(--color-blue-500)">Transferencias</span>
        <span class="item item--overdue">Vencido</span>
        <span class="item item--done">Confirmado u omitido</span>
      </p>
    </section>
  `,
  styles: `
    .cal { gap: 12px; }
    .grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
    .weekday { padding: 4px; font-size: 12px; font-weight: var(--font-weight-medium); text-align: center; color: var(--text-secondary); text-transform: capitalize; }
    .cell { display: flex; flex-direction: column; gap: 3px; min-height: 104px; padding: 6px; border: 1px solid var(--border-primary); border-radius: 8px; font: inherit; text-align: left; color: var(--text-primary); background-color: var(--color-container); cursor: pointer; overflow: hidden; }
    .cell:hover:not(:disabled) { background-color: var(--color-container-hover); }
    .out { opacity: 0.4; cursor: default; background-color: var(--color-surface-inset); }
    .today .day { color: var(--text-inverse); background-color: var(--color-blue-500); }
    .selected { border-color: var(--text-primary); box-shadow: var(--shadow-border-xs); }
    .day { align-self: flex-start; min-width: 22px; padding: 1px 6px; border-radius: 999px; font-size: 12px; font-weight: var(--font-weight-semibold); text-align: center; }
    .cal-chip { display: flex; justify-content: space-between; gap: 4px; padding: 2px 6px; border-left: 3px solid var(--tone); border-radius: 4px; font-size: 11px; line-height: 1.3; background-color: color-mix(in srgb, var(--tone) 12%, transparent); }
    .done { opacity: 0.55; }
    .skipped .chip-amount { text-decoration: line-through; }
    .overdue { box-shadow: inset 0 0 0 1px var(--color-destructive); }
    .chip-amount { flex-shrink: 0; font-weight: var(--font-weight-medium); }
    .more { font-size: 11px; color: var(--text-secondary); }
    .cal-legend { display: flex; flex-wrap: wrap; gap: 8px 16px; margin: 0; }
    .item::before { content: ''; display: inline-block; width: 10px; height: 10px; margin-right: 6px; border-radius: 3px; vertical-align: -1px; background-color: var(--tone); }
    .item--overdue::before { background-color: transparent; box-shadow: inset 0 0 0 1px var(--color-destructive); }
    .item--done::before { background-color: var(--text-subdued); opacity: 0.55; }
    @media (max-width: 760px) {
      .cell { min-height: 64px; padding: 4px; }
      .chip-amount, .cal-chip .truncate { display: none; }
      .cal-chip { min-height: 6px; padding: 0; border-left-width: 0; background-color: var(--tone); }
    }
  `,
})
export class AgendaCalendar {
  readonly days = input.required<CalendarDay[]>();
  readonly chips = input.required<Map<string, CalendarChip[]>>();
  readonly selected = input<string | null>(null);
  readonly today = input.required<string>();
  readonly daySelect = output<string | null>();
  protected readonly weekdays = WEEKDAYS;

  protected label(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    const count = this.chips().get(date)?.length ?? 0;
    const text = dayFormat.format(new Date(year, month - 1, day));
    return `${text}: ${count ? `${count} ${count === 1 ? 'movimiento' : 'movimientos'}` : 'sin movimientos'}`;
  }
}
