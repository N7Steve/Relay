import { Component, input, output } from '@angular/core';
import { Icon } from '../../shared/icon';
import { MonthSwitcher } from '../../shared/month-switcher';
import { TabIndicator } from '../../shared/tab-indicator';

export interface AgendaViewOption {
  value: string;
  label: string;
  icon: string;
}

/**
 * Agenda's page header: title and «Nuevo pago», then one bar with the view
 * tabs and, for the month views, the month switcher on the right.
 */
@Component({
  selector: 'relay-agenda-header',
  imports: [Icon, MonthSwitcher, TabIndicator],
  host: { style: 'display: contents' },
  styles: `
    .ag-head { align-items: center; }
    .ag-head h1 { margin-top: 2px; }
    .ag-new { flex-shrink: 0; }
    .ag-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .ag-views { max-width: 100%; overflow-x: auto; }
    .ag-views button { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
    @media (max-width: 560px) {
      .ag-new-label { display: none; }
      .ag-bar { flex-direction: column; align-items: stretch; }
      .ag-bar .ag-views { align-self: stretch; }
      .ag-bar relay-month-switcher { align-self: center; }
    }
  `,
  template: `
    <header class="page-header ag-head">
      <div>
        <p class="eyebrow">Pagos, ingresos y transferencias programados</p>
        <h1>Agenda</h1>
      </div>
      <button type="button" class="button button--primary ag-new" aria-label="Nuevo pago programado" title="Nuevo pago programado"
        (click)="create.emit()">
        <relay-icon name="plus" /><span class="ag-new-label">Nuevo pago</span>
      </button>
    </header>

    <div class="ag-bar">
      <div class="segmented ag-views" role="tablist" aria-label="Vistas de Agenda" relayTabIndicator>
        @for (option of views(); track option.value) {
          <button type="button" role="tab" [class.active]="view() === option.value" [attr.aria-selected]="view() === option.value"
            (click)="viewChange.emit(option.value)"><relay-icon [name]="option.icon" />{{ option.label }}</button>
        }
      </div>
      @if (month(); as current) {
        <relay-month-switcher [month]="current" (monthChange)="monthChange.emit($event)" />
      }
    </div>
  `,
})
export class AgendaHeader {
  readonly views = input.required<readonly AgendaViewOption[]>();
  readonly view = input.required<string>();
  /** The month on screen; without it the switcher is hidden (views that are not monthly). */
  readonly month = input<Date | null>(null);
  readonly viewChange = output<string>();
  readonly monthChange = output<Date>();
  readonly create = output<void>();
}
