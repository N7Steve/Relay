import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { Finance } from '../core/finance';
import { formatMoney, minorUnits } from '../core/format';
import { type HouseholdReport, Phase3 } from '../core/phase3';
import { monthEnd, monthStart, toCents } from '../core/planning';
import { Icon } from '../shared/icon';
import { MonthSwitcher } from '../shared/month-switcher';

@Component({
  selector: 'relay-household',
  imports: [Icon, MonthSwitcher],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Cuentas compartidas</p>
        <h1>Hogar</h1>
      </div>
      <a class="button button--secondary" [href]="classic">Aportaciones y repartos <relay-icon name="external" /></a>
    </header>

    @if (accounts().length === 0 && finance.accounts()) {
      <section class="card empty-state">
        <span class="empty-icon"><relay-icon name="house" /></span>
        <h2>No participas en ninguna cuenta de hogar</h2>
        <p class="muted">Configura los miembros de una cuenta compartida en Relay clásico.</p>
      </section>
    } @else {
      <div class="toolbar">
        <relay-month-switcher [month]="month()" (monthChange)="month.set($event)" />
        @if (accounts().length > 1) {
          <div class="segmented segmented--small" role="radiogroup" aria-label="Cuenta">
            @for (account of accounts(); track account.id) {
              <button type="button" role="radio" [attr.aria-checked]="account.id === accountId()"
                [class.active]="account.id === accountId()" (click)="selected.set(account.id)">{{ account.name }}</button>
            }
          </div>
        }
      </div>

      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }

      @if (report(); as data) {
        <div class="stats">
          <section class="card stat"><p class="label">Gastos comunes</p><p class="figure">{{ money(data.totals.expenses, data.currency) }}</p></section>
          <section class="card stat"><p class="label">Aportado</p><p class="figure figure--positive">{{ money(data.totals.contributions, data.currency) }}</p></section>
          <section class="card stat"><p class="label">Retirado</p><p class="figure">{{ money(data.totals.withdrawals, data.currency) }}</p></section>
          <section class="card stat">
            <p class="label">Pendiente de revisar</p>
            <p class="figure">{{ data.totals.pending_count }} · {{ money(data.totals.pending_amount, data.currency) }}</p>
          </section>
        </div>

        <div class="grid-2">
          <section class="card">
            <header class="card-header"><h2>Miembros</h2></header>
            <div class="category-bars">
              @for (member of data.members; track member.user_id) {
                <div class="member">
                  <div class="allocation-head">
                    <strong>{{ member.name }}</strong>
                    <span class="amount" [class.amount--income]="Number(member.balance) > 0" [class.amount--debt]="Number(member.balance) < 0">
                      {{ signed(member.balance, data.currency) }}
                    </span>
                  </div>
                  <p class="muted small">
                    Aportó {{ money(member.contributed, data.currency) }} · le corresponde {{ money(member.share, data.currency) }}
                    @if (Number(member.withdrawn) > 0) {
                      · retiró {{ money(member.withdrawn, data.currency) }}
                    }
                  </p>
                </div>
              }
            </div>
            <p class="muted small">Saldo positivo: ha puesto más de su parte.</p>
          </section>

          <section class="card">
            <header class="card-header"><h2>Gastos por categoría</h2></header>
            <div class="category-bars">
              @for (row of data.categories; track row.category_id) {
                <div class="category-bar">
                  <span class="category-name">{{ row.category_name || 'Sin categoría' }}</span>
                  <span class="category-amount">{{ money(row.amount, data.currency) }}</span>
                  <span class="progress progress--thin"><span [style.width.%]="weight(row.amount, data.totals.expenses)"></span></span>
                </div>
              } @empty {
                <p class="muted">Sin gastos este mes.</p>
              }
            </div>
          </section>
        </div>
      } @else if (!error()) {
        <p class="skeleton chart-skeleton">&nbsp;</p>
      }
    }
  `,
})
export class HouseholdPage {
  private readonly phase3 = inject(Phase3);
  protected readonly finance = inject(Finance);
  protected readonly Number = Number;
  protected readonly month = signal(monthStart(new Date()));
  protected readonly selected = signal<string | null>(null);
  protected readonly report = signal<HouseholdReport | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly classic = classicUrl('/household');
  protected readonly accounts = computed(() => (this.finance.accounts() ?? []).filter((account) => account.household));
  protected readonly accountId = computed(() => this.selected() ?? this.accounts()[0]?.id ?? null);

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    effect(() => {
      const id = this.accountId();
      const month = this.month();
      if (id) untracked(() => void this.load(id, month));
    });
  }

  protected money(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency);
  }

  protected signed(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency, { sign: true });
  }

  protected weight(amount: string, total: string): number {
    const sum = Number(total);
    return sum > 0 ? Math.min(100, (Number(amount) / sum) * 100) : 0;
  }

  private requested = 0;

  private async load(id: string, month: Date): Promise<void> {
    const request = ++this.requested;
    this.report.set(null);
    this.error.set(null);
    try {
      const report = await this.phase3.householdReport(id, month, monthEnd(month));
      if (request === this.requested) this.report.set(report);
    } catch (err) {
      if (request === this.requested) this.error.set(errorMessage(err));
    }
  }
}
