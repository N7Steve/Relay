import { Component, computed, inject, signal } from '@angular/core';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { formatMoney, minorUnits, shortDate } from '../core/format';
import { GOAL_STATUS_LABELS, type Goal, Planning, toCents } from '../core/planning';
import { Session } from '../core/session';
import { Icon } from '../shared/icon';

@Component({
  selector: 'relay-goals',
  imports: [Icon],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Ahorro con propósito</p>
        <h1>Objetivos</h1>
      </div>
      <a class="button button--secondary" [href]="classic">Gestionar en Relay clásico <relay-icon name="external" /></a>
    </header>

    @if (!session.user()?.preview_features) {
      <section class="card empty-state">
        <span class="empty-icon"><relay-icon name="target" /></span>
        <h2>Los objetivos están en vista previa</h2>
        <p class="muted">Activa las funciones en vista previa en los ajustes de Relay clásico para usarlos.</p>
        <a class="button button--primary" [href]="classicSettings">Abrir ajustes <relay-icon name="external" /></a>
      </section>
    } @else {
      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }
      @if (goals() === null) {
        <div class="goal-grid">
          @for (card of [1, 2, 3]; track card) {
            <p class="skeleton goal-skeleton">&nbsp;</p>
          }
        </div>
      } @else {
        @for (section of sections(); track section.title) {
          <h2 class="section-title">{{ section.title }}</h2>
          <div class="goal-grid">
            @for (goal of section.goals; track goal.id) {
              <article class="card goal" [attr.data-status]="goal.status">
                <header class="card-header">
                  <h3>{{ goal.name }}</h3>
                  <span class="badge">{{ status(goal) }}</span>
                </header>
                <p class="goal-amounts">
                  <strong>{{ money(goal.balance, goal.currency) }}</strong>
                  <span class="muted">de {{ money(goal.target_amount, goal.currency) }}</span>
                </p>
                <div class="progress" role="progressbar" [attr.aria-valuenow]="percent(goal)" aria-valuemin="0" aria-valuemax="100">
                  <span [style.width.%]="percent(goal)"></span>
                </div>
                <p class="muted small">
                  {{ percent(goal) }} %
                  @if (goal.target_date) {
                    · objetivo {{ date(goal.target_date) }}
                  }
                </p>
              </article>
            }
          </div>
        } @empty {
          <section class="card empty-state">
            <span class="empty-icon"><relay-icon name="target" /></span>
            <h2>Todavía no tienes objetivos</h2>
            <p class="muted">Créalos en Relay clásico; aquí verás su progreso.</p>
          </section>
        }
      }
    }
  `,
})
export class GoalsPage {
  private readonly planning = inject(Planning);
  protected readonly session = inject(Session);
  protected readonly goals = signal<Goal[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly classic = classicUrl('/goals');
  protected readonly classicSettings = classicUrl('/settings/preferences');
  protected readonly date = shortDate;

  protected readonly sections = computed(() => {
    const goals = this.goals() ?? [];
    const active = goals.filter((goal) => goal.state === 'active' || goal.state === 'paused');
    const done = goals.filter((goal) => goal.state === 'completed');
    return [
      { title: 'En curso', goals: active },
      { title: 'Completados', goals: done },
    ].filter((section) => section.goals.length);
  });

  constructor() {
    if (this.session.user()?.preview_features) void this.load();
  }

  protected status(goal: Goal): string {
    return GOAL_STATUS_LABELS[goal.status] ?? goal.status;
  }

  protected percent(goal: Goal): number {
    const value = Number(goal.progress_percent ?? 0);
    return Math.max(0, Math.min(100, Math.round(value)));
  }

  protected money(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency);
  }

  private async load(): Promise<void> {
    try {
      this.goals.set(await this.planning.goals());
    } catch (err) {
      this.error.set(errorMessage(err));
      this.goals.set([]);
    }
  }
}
