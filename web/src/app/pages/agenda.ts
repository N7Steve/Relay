import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AgendaApi,
  type FlowTotal,
  PAYMENT_TYPE_LABELS,
  type Schedule,
  annualTotals,
  calendarDays,
  groupByType,
  isLoanManaged,
  isWritable,
  monthFlow,
  monthlyProvision,
  occurrencesPerYear,
  planningBreakdown,
} from '../core/agenda';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { formatMoney, isoDate, minorUnits, parseDate, shortDate } from '../core/format';
import {
  type Agenda,
  type AgendaOccurrence,
  FREQUENCY_LABELS,
  OCCURRENCE_LABELS,
  type PaymentType,
  isOpen,
  monthLabel,
  monthStart,
  toCents,
} from '../core/planning';
import { Transactions } from '../core/transactions';
import { Disclosures } from '../core/prefs';
import { Icon } from '../shared/icon';
import { AgendaHeader } from './agenda/header';
import { AgendaCalendar, type CalendarChip } from './agenda/calendar';
import { AgendaConfirmDialog, AgendaLoanDialog, type ConfirmTarget } from './agenda/dialogs';
import { AgendaForecast } from './agenda/forecast';
import { AgendaScheduleForm } from './agenda/schedule-form';
import { TabIndicator } from '../shared/tab-indicator';
import { Session } from '../core/session';

type View = 'list' | 'calendar' | 'schedules' | 'forecast';
type MovementFilter = 'all' | 'open' | 'done';
type StatusFilter = 'active' | 'paused' | 'all';
type TypeFilter = PaymentType | 'all';

const VIEWS: { value: View; label: string; icon: string }[] = [
  { value: 'list', label: 'Resumen', icon: 'list' },
  { value: 'calendar', label: 'Calendario', icon: 'calendar-range' },
  { value: 'schedules', label: 'Programaciones', icon: 'repeat' },
  { value: 'forecast', label: 'Previsiones', icon: 'chart-line' },
];

const VIEW_KEY = 'relay-web:agenda-view';
const TYPE_TONES: Record<PaymentType, string> = {
  expense: 'var(--amount-out)',
  income: 'var(--amount-in)',
  transfer: 'var(--color-blue-500)',
};
const TYPE_ICONS: Record<PaymentType, string> = {
  expense: 'arrow-up-right',
  income: 'arrow-down-left',
  transfer: 'arrow-right-left',
};
const SECTION_LABELS: Record<PaymentType, string> = {
  income: 'Ingresos',
  expense: 'Gastos',
  transfer: 'Transferencias',
};
const FLOW_LABELS: Record<PaymentType, string> = {
  income: 'Ingresos previstos',
  expense: 'Gastos previstos',
  transfer: 'Transferencias',
};

interface Row {
  occurrence: AgendaOccurrence;
  schedule: Schedule | undefined;
  type: PaymentType;
  overdue: boolean;
  open: boolean;
  estimated: boolean;
  key: string;
}

interface DayGroup {
  date: string;
  rows: Row[];
  overdue: boolean;
}

interface Look {
  tone: string;
  icon: string;
  logo: string | null;
}

const weekdayShort = new Intl.DateTimeFormat('es-ES', { weekday: 'short' });

function readView(): View {
  try {
    const value = localStorage.getItem(VIEW_KEY);
    return VIEWS.some((view) => view.value === value) ? (value as View) : 'list';
  } catch {
    return 'list';
  }
}

@Component({
  selector: 'relay-agenda',
  host: { class: 'motion-children' },
  imports: [FormsModule, NgTemplateOutlet, Icon, AgendaHeader, AgendaCalendar, AgendaConfirmDialog, AgendaForecast, AgendaLoanDialog, AgendaScheduleForm, TabIndicator],
  template: `
    <relay-agenda-header [views]="views" [view]="view()" [month]="view() === 'list' || view() === 'calendar' ? month() : null"
      (viewChange)="setView($any($event))" (monthChange)="month.set($event)" (create)="openForm(null)" />

    @if (error(); as message) {
      <p class="alert alert--error" role="alert"><relay-icon name="circle-alert" />{{ message }}</p>
    }
    @if (notice(); as message) {
      <p class="alert alert--ok" role="status"><relay-icon name="circle-check" />{{ message }}</p>
    }

    @switch (view()) {
      @case ('list') {
        <ng-container [ngTemplateOutlet]="monthHero" />

        @if (overdueCount() > 0) {
          <div class="alert ag-alert ag-alert--overdue" role="status">
            <relay-icon name="triangle-alert" />
            <span>
              <strong>{{ overdueCount() }} {{ overdueCount() === 1 ? 'movimiento vencido' : 'movimientos vencidos' }}</strong>
              sin confirmar este mes. Confírmalos con el importe real u omítelos.
            </span>
            @if (movementFilter() !== 'open') {
              <button type="button" class="link-button" (click)="movementFilter.set('open')">Ver pendientes</button>
            }
          </div>
        }
        @if (olderPending(); as older) {
          <div class="alert alert--info ag-alert" role="status">
            <relay-icon name="hourglass" />
            <span>Tienes {{ older.count }} {{ older.count === 1 ? 'confirmación pendiente' : 'confirmaciones pendientes' }} de meses anteriores.</span>
            <button type="button" class="link-button" (click)="month.set(older.month)">Revisar pendientes</button>
          </div>
        }

        <section class="card card--flush ag-movements" aria-labelledby="ag-movements-title">
          <header class="ag-section-header">
            <div>
              <h2 id="ag-movements-title">Movimientos de {{ monthName() }}</h2>
              <p class="muted small">{{ movementsCaption() }}</p>
            </div>
            <div class="segmented segmented--small" role="radiogroup" aria-label="Filtrar movimientos" relayTabIndicator>
              @for (option of movementFilters; track option.value) {
                <button type="button" role="radio" [class.active]="movementFilter() === option.value"
                  [attr.aria-checked]="movementFilter() === option.value" (click)="movementFilter.set(option.value)">
                  {{ option.label }} <span class="muted">{{ movementCount(option.value) }}</span>
                </button>
              }
            </div>
          </header>
          @if (typeSections().length) {
            <div class="ag-types">
              @for (section of typeSections(); track section.type) {
                <section class="ag-type" [style.--tone]="typeTone(section.type)" [attr.aria-label]="sectionLabel(section.type)">
                  <button type="button" class="ag-type-toggle" [attr.aria-expanded]="sections.isOpen(section.type)"
                    (click)="sections.toggle(section.type)">
                    <span class="ag-metric-icon"><relay-icon [name]="typeIcon(section.type)" /></span>
                    <span class="ag-type-text">
                      <strong>{{ sectionLabel(section.type) }}</strong>
                      <small>
                        {{ section.count }} {{ section.count === 1 ? 'movimiento' : 'movimientos' }}
                        @if (section.open && section.open < section.count) {
                          · {{ section.open }} por confirmar
                        }
                      </small>
                    </span>
                    <span class="ag-type-total privacy-sensitive" [class.amount--income]="section.type === 'income'">{{ section.subtotal }}</span>
                    <relay-icon name="chevron-down" class="disclosure-caret" />
                  </button>
                  @if (sections.isOpen(section.type)) {
                    <div class="ag-type-body motion-expand" animate.leave="motion-collapse">
                      <ng-container [ngTemplateOutlet]="dayList" [ngTemplateOutletContext]="{ $implicit: section.days, skeleton: 0 }" />
                    </div>
                  }
                </section>
              }
            </div>
          } @else {
            <ng-container [ngTemplateOutlet]="dayList" [ngTemplateOutletContext]="{ $implicit: [], skeleton: 4 }" />
          }
        </section>

        <ng-container [ngTemplateOutlet]="planning" />
      }

      @case ('calendar') {
        <relay-agenda-calendar [days]="days()" [chips]="calendarChips()" [selected]="selectedDay()" [today]="today"
          (daySelect)="selectedDay.set($event)" />
        @if (selectedDay(); as date) {
          <section class="card card--flush ag-movements">
            <header class="ag-section-header">
              <h2 class="ag-capital">{{ longDay(date) }}</h2>
              <button type="button" class="icon-button" aria-label="Cerrar el día" (click)="selectedDay.set(null)"><relay-icon name="x" /></button>
            </header>
            <ng-container [ngTemplateOutlet]="dayList"
              [ngTemplateOutletContext]="{ $implicit: [{ date, rows: byDay().get(date) ?? [], overdue: false }], skeleton: 1 }" />
          </section>
        } @else {
          <ng-container [ngTemplateOutlet]="monthHero" />
        }
      }

      @case ('schedules') {
        <section class="card ag-summary">
          <div class="ag-metric">
            <span class="ag-metric-icon" style="--tone: var(--color-indigo-500)"><relay-icon name="calendar-clock" /></span>
            <div>
              <p class="label">Programaciones activas</p>
              @if (schedulesLoaded()) {
                <p class="ag-metric-value">{{ countFor('active') }}</p>
              } @else {
                <p class="ag-metric-value skeleton ag-skeleton-figure">&nbsp;</p>
              }
              <p class="muted small">{{ countFor('paused') }} en pausa · {{ schedules().length }} en total</p>
            </div>
          </div>
          <div class="ag-metric">
            <span class="ag-metric-icon" style="--tone: var(--amount-out)"><relay-icon name="arrow-up-right" /></span>
            <div>
              <p class="label">Gasto recurrente al mes</p>
              @if (schedulesLoaded()) {
                <p class="ag-metric-value privacy-sensitive">{{ recurringMonthly('expense') }}</p>
              } @else {
                <p class="ag-metric-value skeleton ag-skeleton-figure">&nbsp;</p>
              }
              <p class="muted small">Equivalente mensual de las activas</p>
            </div>
          </div>
          <div class="ag-metric">
            <span class="ag-metric-icon" style="--tone: var(--amount-in)"><relay-icon name="arrow-down-left" /></span>
            <div>
              <p class="label">Ingreso recurrente al mes</p>
              @if (schedulesLoaded()) {
                <p class="ag-metric-value privacy-sensitive amount--income">{{ recurringMonthly('income') }}</p>
              } @else {
                <p class="ag-metric-value skeleton ag-skeleton-figure">&nbsp;</p>
              }
              <p class="muted small">Equivalente mensual de las activas</p>
            </div>
          </div>
        </section>

        <div class="ag-toolbar">
          <div class="segmented segmented--small" role="radiogroup" aria-label="Estado" relayTabIndicator>
            @for (option of statusFilters; track option.value) {
              <button type="button" role="radio" [class.active]="statusFilter() === option.value" [attr.aria-checked]="statusFilter() === option.value"
                (click)="statusFilter.set(option.value)">{{ option.label }} <span class="muted">{{ countFor(option.value) }}</span></button>
            }
          </div>
          <div class="segmented segmented--small" role="radiogroup" aria-label="Tipo" relayTabIndicator>
            @for (option of typeFilters; track option.value) {
              <button type="button" role="radio" [class.active]="typeFilter() === option.value" [attr.aria-checked]="typeFilter() === option.value"
                (click)="typeFilter.set(option.value)">{{ option.label }}</button>
            }
          </div>
          <label class="search ag-search">
            <relay-icon name="search" />
            <input type="search" placeholder="Buscar programaciones…" aria-label="Buscar programaciones" [ngModel]="query()" (ngModelChange)="query.set($event)" />
          </label>
          @if (dueSchedules().length) {
            <button type="button" class="button button--outline" [disabled]="busy() === 'run-due'" (click)="runDue()"
              title="Crea los movimientos pendientes ya vencidos y confirma los automáticos">
              <relay-icon [name]="busy() === 'run-due' ? 'loader-circle' : 'refresh-cw'" [class.spin]="busy() === 'run-due'" />Generar pendientes
            </button>
          }
        </div>

        <section class="card card--flush ag-table-card" aria-labelledby="ag-schedules-title">
          <header class="ag-section-header">
            <div>
              <h2 id="ag-schedules-title">Pagos programados</h2>
              <p class="muted small">{{ scheduleGroups().regular.length }} {{ scheduleGroups().regular.length === 1 ? 'programación' : 'programaciones' }} en este filtro</p>
            </div>
          </header>
          <div class="ag-srow ag-srow--head" aria-hidden="true">
            <span></span><span>Programación</span><span>Frecuencia</span><span class="ag-right">Importe</span><span>Estado</span><span></span>
          </div>
          @if (!schedulesLoaded()) {
            @for (row of [1, 2, 3, 4]; track row) {
              <div class="ag-srow">
                <span class="skeleton ag-skeleton-avatar"></span>
                <span class="skeleton ag-skeleton-text"></span>
                <span class="skeleton ag-skeleton-short"></span>
                <span class="skeleton ag-skeleton-short ag-right"></span>
                <span class="skeleton ag-skeleton-pill"></span>
                <span></span>
              </div>
            }
          }
          @for (schedule of scheduleGroups().regular; track schedule.id) {
            <ng-container [ngTemplateOutlet]="scheduleRow" [ngTemplateOutletContext]="{ $implicit: schedule }" />
          } @empty {
            @if (schedulesLoaded()) {
              <div class="empty-list ag-empty">
                <span class="empty-icon"><relay-icon name="calendar-clock" /></span>
                <p class="muted">{{ schedules().length ? 'Ninguna programación coincide con el filtro.' : 'Todavía no hay programaciones.' }}</p>
                <button type="button" class="button button--secondary" (click)="openForm(null)"><relay-icon name="plus" />Nueva programación</button>
              </div>
            }
          }
        </section>

        @if (scheduleGroups().loan.length) {
          <section class="card card--flush ag-table-card" aria-labelledby="ag-loan-schedules-title">
            <header class="ag-section-header">
              <div>
                <h2 id="ag-loan-schedules-title">Gestionadas por préstamos</h2>
                <p class="muted small">Cuotas que mantiene el contrato del préstamo: se cambian desde el préstamo, no aquí.</p>
              </div>
            </header>
            <div class="ag-srow ag-srow--head" aria-hidden="true">
              <span></span><span>Programación</span><span>Frecuencia</span><span class="ag-right">Importe</span><span>Estado</span><span></span>
            </div>
            @for (schedule of scheduleGroups().loan; track schedule.id) {
              <ng-container [ngTemplateOutlet]="scheduleRow" [ngTemplateOutletContext]="{ $implicit: schedule }" />
            }
          </section>
        }
      }

      @case ('forecast') {
        <relay-agenda-forecast />
      }
    }

    <!-- Shared pieces -->
    <ng-template #scheduleRow let-schedule>
      <div class="ag-srow" [class.ag-srow--muted]="schedule.status !== 'active'">
        <ng-container [ngTemplateOutlet]="avatar" [ngTemplateOutletContext]="{ $implicit: lookFor(schedule) }" />
        <span class="ag-main">
          <span class="ag-title">
            <strong class="truncate">{{ schedule.title }}</strong>
            <ng-container [ngTemplateOutlet]="badges" [ngTemplateOutletContext]="{ $implicit: schedule, estimated: schedule.amount_estimated }" />
          </span>
          <small class="truncate">{{ routeText(schedule) }}</small>
        </span>
        <span class="ag-meta">
          <span>{{ frequency(schedule.frequency) }}</span>
          <small>
            @if (schedule.status === 'active' && schedule.next_run_date) {
              Próximo: {{ short(schedule.next_run_date) }}
            } @else if (schedule.end_date) {
              Hasta {{ short(schedule.end_date) }}
            } @else {
              Desde {{ short(schedule.start_date) }}
            }
          </small>
        </span>
        <span class="ag-figure">
          <span class="amount privacy-sensitive" [class.amount--income]="schedule.payment_type === 'income'">{{ scheduleAmount(schedule) }}</span>
          @if (provision(schedule); as text) {
            <small class="muted privacy-sensitive" title="Lo que conviene apartar cada mes">Provisión {{ text }}/mes</small>
          }
        </span>
        <span class="status" [attr.data-status]="schedule.status === 'active' ? 'confirmed' : schedule.status === 'paused' ? 'pending' : 'skipped'">
          {{ scheduleStatus(schedule.status) }}
        </span>
        <span class="ag-actions">
          @if (!writable(schedule)) {
            <span class="ag-readonly"><relay-icon name="lock" />Sólo lectura</span>
          } @else if (loanManaged(schedule)) {
            <button type="button" class="button button--secondary button--small" (click)="openLoanSeries(schedule)">
              <relay-icon name="landmark" />Ver préstamo
            </button>
          } @else {
            @if (schedule.status !== 'completed') {
              <button type="button" class="icon-button" [attr.aria-label]="schedule.status === 'active' ? 'Pausar' : 'Reanudar'"
                [title]="schedule.status === 'active' ? 'Pausar' : 'Reanudar'" [disabled]="busy() === schedule.id" (click)="toggleStatus(schedule)">
                <relay-icon [name]="schedule.status === 'active' ? 'pause' : 'play'" />
              </button>
            }
            <button type="button" class="icon-button" aria-label="Editar" title="Editar" (click)="openForm(schedule)"><relay-icon name="pencil-line" /></button>
            <button type="button" class="icon-button ag-danger" [class.ag-confirming]="confirmDelete() === schedule.id"
              [attr.aria-label]="confirmDelete() === schedule.id ? 'Confirmar eliminación' : 'Eliminar'"
              [title]="confirmDelete() === schedule.id ? 'Pulsa otra vez para eliminar' : 'Eliminar'"
              [disabled]="busy() === schedule.id" (click)="removeSchedule(schedule)">
              <relay-icon name="trash-2" />
              @if (confirmDelete() === schedule.id) {
                <span class="small">¿Eliminar?</span>
              }
            </button>
          }
        </span>
      </div>
    </ng-template>

    <ng-template #monthHero>
      <section class="card ag-hero" aria-label="Resumen del mes">
        <div class="ag-hero-lead">
          <p class="label">Por pagar en {{ monthName() }}</p>
          @if (agenda(); as data) {
            <p class="hero-value privacy-sensitive">{{ totals(data.remaining_expenses) }}</p>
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
            <div class="ag-flow" [style.--tone]="typeTone(type)">
              <span class="ag-flow-icon"><relay-icon [name]="typeIcon(type)" /></span>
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
    </ng-template>

    <ng-template #planning>
      <section class="card ag-planning" aria-labelledby="ag-planning-title">
        <header class="ag-planning-header">
          <div>
            <h2 id="ag-planning-title">Planificación recurrente</h2>
            <p class="muted small">Gastos activos y recurrentes, llevados a su coste mensual y anual sin mezclar monedas.</p>
          </div>
          <div class="ag-planning-figures">
            <div>
              <p class="label">Al mes</p>
              @if (agenda()) {
                <p class="ag-metric-value privacy-sensitive">{{ totals(agenda()?.recurring_monthly_expenses) }}</p>
              } @else {
                <p class="ag-metric-value skeleton ag-skeleton-figure">&nbsp;</p>
              }
            </div>
            <div>
              <p class="label">Al año</p>
              @if (agenda()) {
                <p class="ag-metric-value privacy-sensitive">{{ annualText() }}</p>
              } @else {
                <p class="ag-metric-value skeleton ag-skeleton-figure">&nbsp;</p>
              }
            </div>
          </div>
        </header>
        @if (breakdown().length) {
          <ul class="ag-breakdown">
            @for (row of visibleBreakdown(); track row.categoryId + row.currency) {
              <li>
                <span class="ag-cat-icon" [style.--tone]="categoryColor(row.categoryId)"><relay-icon [name]="categoryIcon(row.categoryId)" /></span>
                <span class="ag-cat-name">
                  <span class="truncate">{{ categoryName(row.categoryId) }}</span>
                  <span class="ag-cat-bar" aria-hidden="true"><span [style.width.%]="share(row.annual, row.currency)" [style.--tone]="categoryColor(row.categoryId)"></span></span>
                </span>
                <span class="ag-cat-amount">
                  <strong class="privacy-sensitive">{{ row.estimated ? '≈' : '' }}{{ decimalMoney(row.monthly, row.currency) }}<small class="muted">/mes</small></strong>
                  <small class="muted privacy-sensitive">{{ row.estimated ? '≈' : '' }}{{ decimalMoney(row.annual, row.currency) }}/año</small>
                </span>
              </li>
            }
          </ul>
          @if (breakdown().length > breakdownLimit) {
            <button type="button" class="link-button ag-more-button" (click)="breakdownOpen.set(!breakdownOpen())">
              {{ breakdownOpen() ? 'Mostrar menos' : 'Ver las ' + breakdown().length + ' categorías' }}
            </button>
          }
          @if (hasEstimates()) {
            <p class="muted small">≈ Los totales incluyen importes marcados como estimados.</p>
          }
        } @else if (schedulesLoaded()) {
          <p class="muted small">No hay gastos recurrentes activos.</p>
        } @else {
          @for (row of [1, 2, 3]; track row) {
            <p class="skeleton ag-skeleton-line">&nbsp;</p>
          }
        }
      </section>
    </ng-template>

    <ng-template #avatar let-look>
      <span class="tx-avatar" [style.--tone]="look.tone">
        @if (look.logo) {
          <img [src]="look.logo" alt="" loading="lazy" />
        } @else {
          <relay-icon [name]="look.icon" />
        }
      </span>
    </ng-template>

    <ng-template #badges let-schedule let-estimated="estimated">
      @if (loanManaged(schedule)) {
        <span class="ag-badge ag-badge--loan" title="La cuota la fija el contrato del préstamo"><relay-icon name="landmark" />Préstamo</span>
      }
      @if (estimated) {
        <span class="ag-badge" title="Importe estimado">≈ Estimado</span>
      }
      @if (schedule?.auto_confirm) {
        <span class="ag-badge" title="Se confirma automáticamente en su fecha"><relay-icon name="zap" />Auto</span>
      }
      @if (schedule?.shared_expense && sharedExpenses()) {
        <span class="ag-badge" title="Gasto compartido con el hogar"><relay-icon name="users" />Compartido</span>
      }
    </ng-template>

    <ng-template #dayList let-groups let-skeleton="skeleton">
      @if (!agenda()) {
        @for (row of skeletonRows(skeleton); track row) {
          <div class="ag-day">
            <span class="ag-date"><span class="skeleton ag-skeleton-date"></span></span>
            <div class="ag-day-rows">
              <div class="ag-row">
                <span class="skeleton ag-skeleton-avatar"></span>
                <span class="skeleton ag-skeleton-text"></span>
                <span class="skeleton ag-skeleton-pill"></span>
                <span class="skeleton ag-skeleton-short"></span>
                <span></span>
              </div>
            </div>
          </div>
        }
      }
      @for (group of groups; track group.date) {
        <div class="ag-day" [class.ag-day--today]="group.date === today">
          <span class="ag-date" [class.ag-date--overdue]="group.overdue" [class.ag-date--today]="group.date === today">
            <strong>{{ dayNumber(group.date) }}</strong><small>{{ group.date === today ? 'hoy' : weekdayOf(group.date) }}</small>
          </span>
          <div class="ag-day-rows">
            @for (row of group.rows; track row.key) {
              <div class="ag-row" [class.ag-row--done]="!row.open">
                <ng-container [ngTemplateOutlet]="avatar" [ngTemplateOutletContext]="{ $implicit: lookFor(row.schedule) }" />
                <span class="ag-main">
                  <span class="ag-title">
                    <strong class="truncate">{{ row.schedule?.title ?? 'Programación' }}</strong>
                    <ng-container [ngTemplateOutlet]="badges" [ngTemplateOutletContext]="{ $implicit: row.schedule, estimated: row.estimated }" />
                  </span>
                  <small class="truncate">
                    {{ row.schedule ? routeText(row.schedule) : '' }}
                    @if (row.schedule) {
                      · {{ frequency(row.schedule.frequency) }}
                    }
                  </small>
                </span>
                <span class="status" [attr.data-status]="row.overdue ? 'overdue' : row.occurrence.status">
                  {{ row.overdue ? 'Vencido' : statusLabel(row) }}
                </span>
                <span class="amount privacy-sensitive ag-amount" [class.ag-strike]="isSkipped(row)"
                  [class.amount--income]="row.type === 'income' && !isSkipped(row)">{{ amount(row) }}</span>
                <span class="ag-actions">
                  @if (row.schedule) {
                    @if (!writable(row.schedule)) {
                      <span class="ag-readonly" title="Sólo lectura"><relay-icon name="lock" /></span>
                    } @else {
                      @if (row.open) {
                        <button type="button" class="icon-button ag-confirm" aria-label="Confirmar" title="Confirmar" [disabled]="busy() === row.key" (click)="openConfirm(row)">
                          <relay-icon name="circle-check" />
                        </button>
                        <button type="button" class="icon-button" aria-label="Omitir" title="Omitir" [disabled]="busy() === row.key" (click)="act(row, 'skip')">
                          <relay-icon name="circle-x" />
                        </button>
                      } @else if (row.occurrence.occurrence_id && isSkipped(row)) {
                        <button type="button" class="icon-button" aria-label="Restaurar" title="Restaurar" [disabled]="busy() === row.key" (click)="act(row, 'restore')">
                          <relay-icon name="refresh-cw" />
                        </button>
                      } @else if (row.occurrence.occurrence_id && row.occurrence.status === 'confirmed') {
                        <button type="button" class="icon-button" aria-label="Deshacer confirmación" title="Deshacer confirmación" [disabled]="busy() === row.key"
                          (click)="act(row, 'retract')">
                          <relay-icon name="undo-2" />
                        </button>
                      }
                      @if (loanManaged(row.schedule)) {
                        <button type="button" class="icon-button" aria-label="Gestionada por el préstamo" title="Gestionada por el préstamo" (click)="openLoanSeries(row.schedule)">
                          <relay-icon name="landmark" />
                        </button>
                      } @else {
                        <button type="button" class="icon-button" aria-label="Editar programación" title="Editar programación" (click)="openForm(row.schedule)">
                          <relay-icon name="pencil-line" />
                        </button>
                      }
                    }
                  }
                </span>
              </div>
            }
          </div>
        </div>
      } @empty {
        @if (agenda()) {
          <div class="empty-list ag-empty">
            <span class="empty-icon"><relay-icon name="calendar-check" /></span>
            <p class="muted">{{ movementFilter() === 'all' || view() === 'calendar' ? 'No hay movimientos programados.' : 'Nada en este filtro.' }}</p>
          </div>
        }
      }
    </ng-template>

    @if (confirming(); as item) {
      <relay-agenda-confirm-dialog animate.leave="motion-dialog-leave" [item]="item" [today]="today" (confirmed)="onConfirmed()" (closed)="confirming.set(null)" />
    }
    @if (loanSeries(); as schedule) {
      <relay-agenda-loan-dialog animate.leave="motion-dialog-leave" [schedule]="schedule" [loanName]="accountName(schedule.loan_account_id ?? schedule.target_account_id)"
        [accountName]="accountName(schedule.account_id)" [amountText]="scheduleAmount(schedule)" (closed)="loanSeries.set(null)" />
    }

    @if (editing() !== undefined) {
      <relay-agenda-schedule-form animate.leave="motion-dialog-leave" [schedule]="editing() ?? null" (saved)="reload()" (closed)="editing.set(undefined)" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    h2 { margin: 0; font-size: 16px; font-weight: var(--font-weight-semibold); }
    .ag-capital::first-letter { text-transform: uppercase; }

    /* Month hero */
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
    .ag-flows { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; padding-left: 24px; border-left: 1px solid var(--border-primary); }
    .ag-flow { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 14px; border-radius: 10px; background-color: color-mix(in oklab, var(--tone) 6%, transparent); }
    .ag-flow-icon { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent); }
    .ag-flow-icon .icon { width: 16px; height: 16px; }
    .ag-flow-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .ag-flow-value { font-size: 18px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }

    /* Alerts */
    .ag-alert { flex-wrap: wrap; }
    .ag-alert > span { flex: 1; min-width: 12rem; }
    .ag-alert--overdue { color: var(--text-primary); background-color: color-mix(in srgb, var(--color-destructive) 9%, transparent); }
    .ag-alert--overdue > .icon { color: var(--color-destructive); }

    /* Section headers */
    .ag-section-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 16px 12px; }
    .ag-section-header p { margin-top: 2px; }

    /* Day list */
    .ag-movements { padding-bottom: 0; overflow: hidden; }
    .ag-day { display: grid; grid-template-columns: 72px minmax(0, 1fr); border-top: 1px solid var(--border-primary); }
    .ag-day--today { background-color: color-mix(in oklab, var(--color-blue-500) 4%, transparent); }
    .ag-date { display: flex; flex-direction: column; align-items: center; padding: 14px 0 0; line-height: 1.1; }
    .ag-date strong { font-size: 22px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .ag-date small { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-secondary); }
    .ag-date--today strong, .ag-date--today small { color: var(--color-blue-500); }
    .ag-date--overdue strong, .ag-date--overdue small { color: var(--amount-out); }
    .ag-day-rows { display: flex; flex-direction: column; min-width: 0; }
    .ag-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto minmax(104px, auto) 108px; align-items: center; gap: 12px; padding: 12px 16px 12px 0; }
    .ag-row + .ag-row { border-top: 1px solid var(--divider); }
    .ag-row--done .ag-main strong, .ag-row--done .ag-amount:not(.amount--income) { color: var(--text-secondary); }
    .ag-row--done .tx-avatar { opacity: 0.6; }
    .ag-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .ag-title { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .ag-title strong { font-weight: var(--font-weight-medium); }
    .ag-main small, .ag-meta small { font-size: 12px; color: var(--text-secondary); }
    .ag-badge { display: inline-flex; flex-shrink: 0; align-items: center; gap: 3px; padding: 1px 6px; border-radius: 999px; font-size: 11px; font-weight: var(--font-weight-medium); white-space: nowrap; color: var(--text-secondary); background-color: var(--color-surface-inset); }
    .ag-badge .icon { width: 11px; height: 11px; }
    .ag-badge--loan { color: var(--color-indigo-500); background-color: color-mix(in oklab, var(--color-indigo-500) 12%, transparent); }
    .ag-amount { text-align: right; font-size: 15px; }
    .ag-strike { text-decoration: line-through; color: var(--text-secondary); }
    .ag-actions { display: flex; justify-content: flex-end; align-items: center; gap: 2px; }
    .ag-confirm:hover { color: var(--color-success); }
    .ag-readonly { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--text-secondary); white-space: nowrap; }
    .ag-readonly .icon { width: 14px; height: 14px; }
    .ag-danger:hover, .ag-confirming { color: var(--color-destructive); }
    .ag-confirming { width: auto; gap: 4px; padding: 0 8px; }
    .ag-types { display: flex; flex-direction: column; gap: 16px; padding: 4px 16px 16px; }
    .ag-type { border-radius: 14px; overflow: hidden; background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
    .ag-type-toggle { display: flex; align-items: center; gap: 12px; width: 100%; padding: 14px 16px; border: 0; font: inherit; text-align: left;
      color: var(--text-primary); background-color: color-mix(in oklab, var(--tone) 7%, var(--color-container)); cursor: pointer; }
    .ag-type-toggle:hover { background-color: color-mix(in oklab, var(--tone) 11%, var(--color-container)); }
    .ag-type-text { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
    .ag-type-text strong { font-size: 15px; font-weight: var(--font-weight-semibold); }
    .ag-type-text small { font-size: 12px; color: var(--text-secondary); }
    .ag-type-total { font-size: 17px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .ag-empty { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 40px 16px; border-top: 1px solid var(--border-primary); }

    /* Planning */
    .ag-planning { gap: 14px; }
    .ag-planning-header { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 16px; }
    .ag-planning-header p { margin-top: 2px; }
    .ag-planning-figures { display: flex; gap: 32px; }
    .ag-metric-value { font-size: 20px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
    .ag-breakdown { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 32px; margin: 0; padding: 0; list-style: none; }
    .ag-breakdown li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--divider); }
    .ag-cat-icon { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 999px; color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
    .ag-cat-icon .icon { width: 15px; height: 15px; }
    .ag-cat-name { display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: 14px; }
    .ag-cat-bar { display: block; height: 5px; border-radius: 999px; overflow: hidden; background-color: var(--color-surface-inset); }
    .ag-cat-bar span { display: block; height: 100%; border-radius: inherit; background-color: var(--tone); }
    .ag-cat-amount { display: flex; flex-direction: column; align-items: flex-end; text-align: right; }
    .ag-cat-amount strong { font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
    .ag-cat-amount small { font-size: 12px; }
    .ag-more-button { align-self: flex-start; }

    /* Schedules */
    .ag-summary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
    .ag-metric { display: flex; gap: 12px; align-items: flex-start; min-width: 0; }
    .ag-metric + .ag-metric { padding-left: 16px; border-left: 1px solid var(--border-primary); }
    .ag-metric > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .ag-metric-icon { display: grid; place-items: center; flex-shrink: 0; width: 34px; height: 34px; border-radius: 10px; color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
    .ag-metric-icon .icon { width: 17px; height: 17px; }
    .ag-toolbar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; }
    .ag-search { flex: 1; min-width: 200px; }
    .ag-table-card { padding: 0; overflow: hidden; }
    .ag-table-card .ag-section-header { padding-top: 14px; }
    .ag-srow { display: grid; grid-template-columns: auto minmax(0, 2.2fr) minmax(0, 1fr) minmax(120px, auto) 96px 200px; align-items: center; gap: 14px; padding: 12px 16px; }
    .ag-srow + .ag-srow { border-top: 1px solid var(--divider); }
    .ag-srow--head { padding-block: 10px; font-size: 12px; font-weight: var(--font-weight-medium); color: var(--text-secondary); background-color: var(--color-surface-inset); }
    .ag-srow--head > span:first-child { width: 36px; }
    .ag-srow--muted .ag-main strong, .ag-srow--muted .amount { color: var(--text-secondary); }
    .ag-srow--muted .tx-avatar { opacity: 0.6; }
    .ag-srow .status { justify-self: start; margin: 0; }
    .ag-right { justify-self: end; text-align: right; }
    .ag-meta { display: flex; flex-direction: column; min-width: 0; font-size: 13px; }
    .ag-figure { display: flex; flex-direction: column; align-items: flex-end; text-align: right; }
    .ag-figure .amount { font-size: 15px; }
    .ag-figure small { font-size: 11px; }

    /* Skeletons (same footprint as the content they stand for) */
    .ag-skeleton-hero { width: 11rem; height: 34px; }
    .ag-skeleton-figure { width: 8rem; height: 26px; }
    .ag-skeleton-short { width: 6rem; height: 20px; }
    .ag-skeleton-text { width: 70%; height: 32px; }
    .ag-skeleton-line { height: 40px; margin: 0; }
    .ag-skeleton-avatar { width: 36px; height: 36px; border-radius: 999px; }
    .ag-skeleton-pill { width: 64px; height: 18px; }
    .ag-skeleton-date { width: 32px; height: 34px; }

    @media (max-width: 1100px) {
      .ag-hero { grid-template-columns: minmax(0, 1fr); }
      .ag-flows { padding-left: 0; padding-top: 16px; border-left: 0; border-top: 1px solid var(--border-primary); }
      .ag-srow { grid-template-columns: auto minmax(0, 1fr) minmax(0, 0.8fr) auto auto; }
      .ag-srow > .status { display: none; }
      .ag-srow--head > span:nth-child(5) { display: none; }
      .ag-breakdown { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 760px) {
      .ag-flows { grid-template-columns: minmax(0, 1fr); }
      .ag-flow { flex-direction: row; align-items: center; }
      .ag-summary { grid-template-columns: minmax(0, 1fr); }
      .ag-metric + .ag-metric { padding-left: 0; padding-top: 12px; border-left: 0; border-top: 1px solid var(--border-primary); }
      .ag-types { gap: 12px; padding: 4px 8px 8px; }
      .ag-type-toggle { gap: 10px; padding: 12px; }
      .ag-day { grid-template-columns: 52px minmax(0, 1fr); }
      .ag-row { grid-template-columns: auto minmax(0, 1fr) auto; gap: 4px 10px; padding-right: 12px; }
      .ag-row .status { display: none; }
      .ag-actions { grid-column: 2 / -1; justify-content: flex-start; }
      .ag-srow, .ag-srow--head { grid-template-columns: auto minmax(0, 1fr) auto; }
      .ag-srow--head, .ag-srow > .ag-meta { display: none; }
      .ag-srow .ag-actions { grid-column: 2 / -1; }
      .ag-planning-figures { gap: 20px; }
    }
  `,
})
export class AgendaPage {
  private readonly agendaApi = inject(AgendaApi);
  private readonly finance = inject(Finance);
  protected readonly tx = inject(Transactions);
  protected readonly sharedExpenses = inject(Session).sharedExpenses;
  protected readonly views = VIEWS;
  protected readonly flowTypes: PaymentType[] = ['income', 'expense', 'transfer'];
  protected readonly breakdownLimit = 6;
  protected readonly statusFilters: { value: StatusFilter; label: string }[] = [
    { value: 'active', label: 'Activas' },
    { value: 'paused', label: 'En pausa' },
    { value: 'all', label: 'Todas' },
  ];
  protected readonly typeFilters: { value: TypeFilter; label: string }[] = [
    { value: 'all', label: 'Todos' },
    { value: 'expense', label: 'Gastos' },
    { value: 'income', label: 'Ingresos' },
    { value: 'transfer', label: 'Transferencias' },
  ];
  protected readonly movementFilters: { value: MovementFilter; label: string }[] = [
    { value: 'all', label: 'Todos' },
    { value: 'open', label: 'Por confirmar' },
    { value: 'done', label: 'Hechos' },
  ];
  protected readonly today = isoDate(new Date());

  protected readonly view = signal<View>(readView());
  protected readonly month = signal(monthStart(new Date()));
  protected readonly agenda = signal<Agenda | null>(null);
  protected readonly schedules = signal<Schedule[]>([]);
  protected readonly schedulesLoaded = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly breakdownOpen = signal(false);
  protected readonly selectedDay = signal<string | null>(null);
  private readonly previousMonthOpen = signal<{ count: number; month: Date } | null>(null);
  protected readonly movementFilter = signal<MovementFilter>('all');
  protected readonly statusFilter = signal<StatusFilter>('active');
  protected readonly typeFilter = signal<TypeFilter>('all');
  protected readonly query = signal('');
  protected readonly confirmDelete = signal<string | null>(null);

  protected readonly confirming = signal<ConfirmTarget | null>(null);
  protected readonly loanSeries = signal<Schedule | null>(null);
  protected readonly editing = signal<Schedule | null | undefined>(undefined);


  private readonly byId = computed(() => new Map(this.schedules().map((schedule) => [schedule.id, schedule])));
  protected readonly rows = computed<Row[]>(() =>
    (this.agenda()?.data ?? []).map((occurrence) => {
      const open = isOpen(occurrence.status);
      const schedule = this.byId().get(occurrence.scheduled_payment_id);
      return {
        occurrence,
        schedule,
        type: schedule?.payment_type ?? 'expense',
        open,
        overdue: occurrence.overdue ?? (open && occurrence.scheduled_date < this.today),
        estimated: occurrence.amount_estimated ?? (open && !!schedule?.amount_estimated),
        key: `${occurrence.scheduled_payment_id}:${occurrence.scheduled_date}`,
      };
    }),
  );
  private readonly filteredRows = computed(() => {
    const filter = this.movementFilter();
    if (filter === 'all') return this.rows();
    return this.rows().filter((row) => (filter === 'open' ? row.open : !row.open));
  });
  /** The month's movements by type (classic's grouped occurrences), each with its day list and subtotal. */
  protected readonly typeSections = computed(() =>
    groupByType(this.filteredRows()).map(({ type, rows }) => ({
      type,
      count: rows.length,
      open: rows.filter((row) => row.open).length,
      days: this.groupByDay(rows),
      subtotal: this.subtotal(type, rows),
    })),
  );
  /** Open or collapsed movement sections, remembered in this browser. */
  protected readonly sections = new Disclosures('agenda-movement-sections');
  protected readonly byDay = computed(() => new Map(this.groupByDay(this.rows()).map((group) => [group.date, group.rows])));
  protected readonly days = computed(() => calendarDays(this.month()));
  protected readonly calendarChips = computed(() => {
    const chips = new Map<string, CalendarChip[]>();
    for (const [date, rows] of this.byDay()) {
      chips.set(
        date,
        rows.map((row) => ({
          key: row.key,
          title: row.schedule?.title ?? 'Programación',
          amount: this.amount(row, true),
          tone: TYPE_TONES[row.type],
          done: !row.open,
          overdue: row.overdue,
          skipped: this.isSkipped(row),
        })),
      );
    }
    return chips;
  });
  protected readonly overdueCount = computed(() => this.rows().filter((row) => row.overdue).length);
  protected readonly monthName = computed(() => monthLabel(this.month()).replace(/ de \d+$/, ''));
  protected readonly flow = computed(() =>
    monthFlow(this.agenda()?.data ?? [], (occurrence) => this.byId().get(occurrence.scheduled_payment_id)?.payment_type),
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
  protected readonly olderPending = computed(() => {
    const older = this.agenda()?.older_pending;
    if (!older) return this.previousMonthOpen();
    return older.count && older.first_date ? { count: older.count, month: monthStart(parseDate(older.first_date)) } : null;
  });
  protected readonly breakdown = computed(() => planningBreakdown(this.schedules()));
  protected readonly visibleBreakdown = computed(() =>
    this.breakdownOpen() ? this.breakdown() : this.breakdown().slice(0, this.breakdownLimit),
  );
  private readonly breakdownMax = computed(() => {
    const max = new Map<string, number>();
    for (const row of this.breakdown()) max.set(row.currency, Math.max(max.get(row.currency) ?? 0, row.annual));
    return max;
  });
  protected readonly hasEstimates = computed(() => this.breakdown().some((row) => row.estimated));
  protected readonly annualText = computed(() => {
    const server = this.agenda()?.recurring_annual_expenses;
    if (server) return this.totals(server);
    const totals = annualTotals(this.breakdown());
    if (!totals.length) return this.agenda() ? formatMoney(0, this.agenda()!.remaining_expenses[0]?.currency ?? 'EUR') : '—';
    return totals.map((total) => this.decimalMoney(total.amount, total.currency)).join(' + ');
  });
  protected readonly filteredSchedules = computed(() => {
    const status = this.statusFilter();
    const type = this.typeFilter();
    const text = this.query().trim().toLocaleLowerCase('es');
    return this.schedules()
      .filter((schedule) => status === 'all' || schedule.status === status)
      .filter((schedule) => type === 'all' || schedule.payment_type === type)
      .filter((schedule) => !text || schedule.title.toLocaleLowerCase('es').includes(text))
      .sort((a, b) => (a.next_run_date ?? '9999').localeCompare(b.next_run_date ?? '9999') || a.title.localeCompare(b.title));
  });
  /** Series the user manages here, and the ones a loan contract keeps (edited from the loan). */
  protected readonly scheduleGroups = computed(() => {
    const schedules = this.filteredSchedules();
    return { regular: schedules.filter((schedule) => !isLoanManaged(schedule)), loan: schedules.filter((schedule) => isLoanManaged(schedule)) };
  });
  /** Active series with occurrences already due that the job has not generated yet. */
  protected readonly dueSchedules = computed(() =>
    this.schedules().filter(
      (schedule) => schedule.status === 'active' && isWritable(schedule) && !!schedule.next_run_date && schedule.next_run_date <= this.today,
    ),
  );

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    void this.tx.loadReferences().catch(() => undefined);
    void this.loadSchedules();
    effect(() => {
      const month = this.month();
      untracked(() => {
        this.selectedDay.set(null);
        void this.load(month);
      });
    });
  }

  protected setView(view: View): void {
    this.view.set(view);
    this.notice.set(null);
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      // Private mode: the view simply is not remembered.
    }
  }

  // ── Presentation helpers ────────────────────────────────────

  protected short(date: string): string {
    return shortDate(date);
  }

  protected longDay(date: string): string {
    return new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).format(parseDate(date));
  }

  protected dayNumber(date: string): number {
    return parseDate(date).getDate();
  }

  protected weekdayOf(date: string): string {
    return weekdayShort.format(parseDate(date)).replace('.', '');
  }

  protected cellLabel(date: string): string {
    const count = this.byDay().get(date)?.length ?? 0;
    return `${this.longDay(date)}: ${count ? `${count} ${count === 1 ? 'movimiento' : 'movimientos'}` : 'sin movimientos'}`;
  }

  protected skeletonRows(count: number): number[] {
    return Array.from({ length: count }, (_, index) => index);
  }

  protected frequency(value: string): string {
    return FREQUENCY_LABELS[value] ?? value;
  }

  protected typeLabel(value: PaymentType): string {
    return PAYMENT_TYPE_LABELS[value];
  }

  protected typeTone(value: PaymentType): string {
    return TYPE_TONES[value];
  }

  protected typeIcon(value: PaymentType): string {
    return TYPE_ICONS[value];
  }

  protected sectionLabel(value: PaymentType): string {
    return SECTION_LABELS[value];
  }

  /** Signed like the rows (expenses negative), skipped and rejected occurrences left out. */
  private subtotal(type: PaymentType, rows: readonly Row[]): string {
    const totals = monthFlow(
      rows.map((row) => row.occurrence),
      () => type,
    );
    if (!totals.length) return formatMoney(0, rows[0]?.occurrence.currency ?? 'EUR');
    return totals
      .map((total) => this.decimalMoney(type === 'expense' ? -total.total : total.total, total.currency, type !== 'transfer'))
      .join(' + ');
  }

  protected flowLabel(value: PaymentType): string {
    return FLOW_LABELS[value];
  }

  protected flowFor(type: PaymentType): FlowTotal[] {
    return this.flow().filter((row) => row.type === type);
  }

  protected flowText(type: PaymentType): string {
    const rows = this.flowFor(type);
    if (!rows.length) return '—';
    return rows.map((row) => this.decimalMoney(row.total, row.currency, type === 'income')).join(' + ');
  }

  protected flowCaption(type: PaymentType): string {
    const rows = this.flowFor(type);
    const count = rows.reduce((sum, row) => sum + row.count, 0);
    const open = rows.reduce((sum, row) => sum + row.open, 0);
    if (!count) return 'Nada programado';
    const done = count - open;
    return `${count} ${count === 1 ? 'movimiento' : 'movimientos'} · ${open ? `${open} por confirmar` : 'todos hechos'}${open && done ? ` · ${done} hechos` : ''}`;
  }

  protected movementsCaption(): string {
    if (!this.agenda()) return '';
    const count = this.rows().length;
    return count ? `${count} ${count === 1 ? 'movimiento programado' : 'movimientos programados'} este mes` : 'Nada programado este mes';
  }

  protected movementCount(filter: MovementFilter): number {
    const rows = this.rows();
    return filter === 'all' ? rows.length : rows.filter((row) => (filter === 'open' ? row.open : !row.open)).length;
  }

  protected statusLabel(row: Row): string {
    return OCCURRENCE_LABELS[row.occurrence.status] ?? row.occurrence.status;
  }

  protected isSkipped(row: Row): boolean {
    return row.occurrence.status === 'skipped' || row.occurrence.status === 'rejected';
  }

  protected scheduleStatus(status: string): string {
    return status === 'active' ? 'Activa' : status === 'paused' ? 'En pausa' : 'Completada';
  }

  protected countFor(filter: StatusFilter): number {
    return filter === 'all' ? this.schedules().length : this.schedules().filter((schedule) => schedule.status === filter).length;
  }

  protected loanManaged(schedule: Schedule | undefined): boolean {
    return isLoanManaged(schedule);
  }

  protected writable(schedule: Schedule | undefined): boolean {
    return isWritable(schedule);
  }

  protected accountName(id: string | null | undefined): string {
    return this.finance.allAccounts().find((account) => account.id === id)?.name ?? '';
  }

  protected categoryName(id: string | null): string {
    return this.tx.categories().find((category) => category.id === id)?.name ?? 'Sin categoría';
  }

  protected categoryColor(id: string | null): string {
    return this.tx.categories().find((category) => category.id === id)?.color || 'var(--text-subdued)';
  }

  protected categoryIcon(id: string | null): string {
    return this.tx.categories().find((category) => category.id === id)?.icon || 'shapes';
  }

  protected share(annual: number, currency: string): number {
    const max = this.breakdownMax().get(currency) ?? 0;
    return max > 0 ? Math.max(2, (annual / max) * 100) : 0;
  }

  protected routeText(schedule: Schedule): string {
    const parts = [this.typeLabel(schedule.payment_type), this.accountName(schedule.account_id)];
    if (schedule.payment_type === 'transfer' && schedule.target_account_id) parts[1] += ` → ${this.accountName(schedule.target_account_id)}`;
    else if (schedule.category_id) parts.push(this.categoryName(schedule.category_id));
    return parts.filter(Boolean).join(' · ');
  }

  protected lookFor(schedule: Schedule | undefined): Look {
    if (!schedule) return { tone: 'var(--text-subdued)', icon: 'calendar', logo: null };
    if (isLoanManaged(schedule)) return { tone: 'var(--color-indigo-500)', icon: 'landmark', logo: null };
    if (schedule.payment_type === 'transfer') return { tone: TYPE_TONES.transfer, icon: 'arrow-right-left', logo: null };
    const merchant = this.tx.merchants().find((item) => item.id === schedule.merchant_id);
    const category = this.tx.categories().find((item) => item.id === schedule.category_id);
    return {
      tone: category?.color || TYPE_TONES[schedule.payment_type],
      icon: category?.icon || (schedule.payment_type === 'income' ? 'circle-dollar-sign' : 'receipt'),
      logo: merchant?.logo_url ?? null,
    };
  }

  protected amount(row: Row, compact = false): string {
    const { amount, currency } = row.occurrence;
    const cents = Math.abs(toCents(amount, minorUnits(currency)));
    const signed = row.type === 'expense' ? -cents : cents;
    const text = formatMoney(signed, currency, { sign: row.type !== 'transfer' && !compact });
    return row.estimated ? `≈${text}` : text;
  }

  protected scheduleAmount(schedule: Schedule): string {
    const cents = Math.abs(toCents(schedule.amount, minorUnits(schedule.currency)));
    const signed = schedule.payment_type === 'expense' ? -cents : cents;
    const text = formatMoney(signed, schedule.currency, { sign: schedule.payment_type !== 'transfer' });
    return schedule.amount_estimated ? `≈${text}` : text;
  }

  protected provision(schedule: Schedule): string | null {
    const amount = schedule.status === 'active' ? monthlyProvision(schedule) : null;
    return amount === null ? null : `${schedule.amount_estimated ? '≈' : ''}${this.decimalMoney(amount, schedule.currency)}`;
  }

  /** Monthly equivalent of active recurring series of one type, per currency. */
  protected recurringMonthly(type: PaymentType): string {
    const totals = new Map<string, number>();
    for (const schedule of this.schedules()) {
      if (schedule.status !== 'active' || schedule.payment_type !== type || schedule.frequency === 'once') continue;
      const monthly = (Math.abs(Number(schedule.amount)) * occurrencesPerYear(schedule.frequency)) / 12;
      totals.set(schedule.currency, (totals.get(schedule.currency) ?? 0) + monthly);
    }
    if (!totals.size) return '—';
    return [...totals].map(([currency, amount]) => this.decimalMoney(amount, currency)).join(' + ');
  }

  protected totals(values: { amount: string; currency: string }[] | undefined): string {
    if (!values) return '—';
    return values.map((value) => formatMoney(toCents(value.amount, minorUnits(value.currency)), value.currency)).join(' + ');
  }

  protected decimalMoney(amount: number, currency: string, sign = false): string {
    return formatMoney(Math.round(amount * minorUnits(currency)), currency, { sign });
  }

  private groupByDay(rows: readonly Row[]): DayGroup[] {
    const groups: DayGroup[] = [];
    for (const row of rows) {
      const last = groups.at(-1);
      if (last?.date === row.occurrence.scheduled_date) {
        last.rows.push(row);
        last.overdue ||= row.overdue;
      } else {
        groups.push({ date: row.occurrence.scheduled_date, rows: [row], overdue: row.overdue });
      }
    }
    return groups;
  }

  // ── Occurrence actions ──────────────────────────────────────

  protected openConfirm(row: Row): void {
    const schedule = row.schedule;
    if (!schedule) return;
    this.notice.set(null);
    this.confirming.set({
      paymentId: schedule.id,
      scheduledDate: row.occurrence.scheduled_date,
      title: schedule.title,
      type: row.type,
      amount: row.occurrence.amount,
      amountText: this.amount(row),
      currency: row.occurrence.currency,
      account: this.accountName(schedule.account_id),
      target: this.accountName(schedule.target_account_id),
      estimated: row.estimated,
      loanManaged: isLoanManaged(schedule),
    });
  }

  protected onConfirmed(): void {
    this.reload();
    void this.finance.refresh();
  }

  protected async act(row: Row, action: 'skip' | 'restore' | 'retract'): Promise<void> {
    const { scheduled_payment_id: id, scheduled_date: date, occurrence_id: occurrenceId } = row.occurrence;
    if (action === 'retract' && !confirm('Se eliminará la transacción creada al confirmar. ¿Deshacer la confirmación?')) return;
    const ok = await this.run(row.key, () => {
      if (action === 'skip') return this.agendaApi.skip(id, date);
      if (action === 'restore') return this.agendaApi.restore(id, occurrenceId!);
      return this.agendaApi.retract(id, occurrenceId!);
    });
    if (ok && action !== 'skip') void this.finance.refresh();
  }

  /** Runs an action and reloads the month; true when it worked. */
  private async run(key: string, action: () => Promise<unknown>): Promise<boolean> {
    this.busy.set(key);
    this.error.set(null);
    this.notice.set(null);
    try {
      await action();
      await Promise.all([this.load(this.month()), this.loadSchedules()]);
      return true;
    } catch (err) {
      this.error.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  // ── Schedules ───────────────────────────────────────────────

  protected async toggleStatus(schedule: Schedule): Promise<void> {
    await this.run(schedule.id, () => this.agendaApi.setStatus(schedule.id, schedule.status === 'active' ? 'paused' : 'active'));
  }

  protected async removeSchedule(schedule: Schedule): Promise<void> {
    if (this.confirmDelete() !== schedule.id) {
      this.confirmDelete.set(schedule.id);
      setTimeout(() => this.confirmDelete.update((id) => (id === schedule.id ? null : id)), 4000);
      return;
    }
    this.confirmDelete.set(null);
    await this.run(schedule.id, () => this.agendaApi.remove(schedule.id));
  }

  /** Like classic "Generar pendientes": brings every due series up to date. */
  protected async runDue(): Promise<void> {
    let generated = 0;
    let failed = 0;
    const ok = await this.run('run-due', async () => {
      for (const schedule of this.dueSchedules()) {
        try {
          generated += (await this.agendaApi.runDue(schedule.id)).generated ?? 0;
        } catch {
          failed += 1;
        }
      }
    });
    if (!ok) return;
    if (failed) this.error.set(`No se pudieron generar ${failed === 1 ? 'un pago programado' : `${failed} pagos programados`}. Revisa su configuración.`);
    this.notice.set(
      generated ? `Se han generado ${generated} ${generated === 1 ? 'movimiento' : 'movimientos'}.` : 'No había movimientos pendientes de generar.',
    );
    if (generated) void this.finance.refresh();
  }

  protected openLoanSeries(schedule: Schedule): void {
    this.loanSeries.set(schedule);
  }

  protected openForm(schedule: Schedule | null): void {
    if (schedule && isLoanManaged(schedule)) {
      this.openLoanSeries(schedule);
      return;
    }
    this.editing.set(schedule);
  }

  protected reload(): void {
    void Promise.all([this.load(this.month()), this.loadSchedules()]);
  }

  // ── Loading ─────────────────────────────────────────────────

  private requested = 0;

  private async load(month: Date): Promise<void> {
    const request = ++this.requested;
    try {
      const agenda = await this.agendaApi.agenda(month);
      if (request !== this.requested) return;
      this.agenda.set(agenda);
      if (agenda.older_pending === undefined) void this.checkPreviousMonth(month, request);
    } catch (err) {
      if (request === this.requested) this.error.set(errorMessage(err));
    }
  }

  /** Servers without older_pending: open occurrences of the previous month only. */
  private async checkPreviousMonth(month: Date, request: number): Promise<void> {
    this.previousMonthOpen.set(null);
    const previous = monthStart(month, -1);
    if (isoDate(previous) > this.today) return;
    try {
      const agenda = await this.agendaApi.agenda(previous);
      const count = agenda.data.filter((item) => isOpen(item.status) && item.scheduled_date < this.today).length;
      if (request === this.requested && count) this.previousMonthOpen.set({ count, month: previous });
    } catch {
      // Only a hint; ignore failures.
    }
  }

  private async loadSchedules(): Promise<void> {
    try {
      this.schedules.set(await this.agendaApi.schedules());
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.schedulesLoaded.set(true);
    }
  }

}
