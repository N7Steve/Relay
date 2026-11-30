import { Component, computed, input, output } from '@angular/core';
import { monthLabel, monthStart } from '../core/planning';
import { Icon } from './icon';

/** "‹ noviembre de 2026 ›" with a shortcut back to the current month. */
@Component({
  selector: 'relay-month-switcher',
  imports: [Icon],
  template: `
    <div class="month-switcher">
      <button type="button" class="icon-button" aria-label="Mes anterior" (click)="monthChange.emit(shift(-1))">
        <relay-icon name="arrow-left" />
      </button>
      <strong>{{ label() }}</strong>
      <button type="button" class="icon-button" aria-label="Mes siguiente" (click)="monthChange.emit(shift(1))">
        <relay-icon name="arrow-right" />
      </button>
      @if (!isCurrent()) {
        <button type="button" class="button button--secondary button--small" (click)="monthChange.emit(current)">Hoy</button>
      }
    </div>
  `,
})
export class MonthSwitcher {
  readonly month = input.required<Date>();
  readonly monthChange = output<Date>();
  protected readonly current = monthStart(new Date());
  protected readonly label = computed(() => monthLabel(this.month()));
  protected readonly isCurrent = computed(() => this.month().getTime() === this.current.getTime());

  protected shift(offset: number): Date {
    return monthStart(this.month(), offset);
  }
}
