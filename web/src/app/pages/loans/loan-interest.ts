import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { errorMessage } from '../../core/api';
import { shortDate } from '../../core/format';
import { type InterestEntry, Loans, loanAmount, loanMoney, loanPercent } from '../../core/loans';
import { Icon } from '../../shared/icon';
import { CatalogDialog } from '../settings/catalog-dialog';

const SHOWN = 12;

/**
 * The interest a contract-managed loan posted to its account, newest first,
 * and each entry's read-only detail: how it was worked out (classic
 * loans/interest_entries/show). It is corrected at its source, never edited.
 */
@Component({
  selector: 'relay-loan-interest',
  imports: [Icon, CatalogDialog],
  template: `
    <section class="card">
      <header class="card-header"><h2><relay-icon name="percent" />Intereses registrados</h2>
        <span class="muted small">Calculados por el préstamo en cada vencimiento</span></header>
      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      } @else if (entries(); as list) {
        @if (list.length) {
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Fecha</th><th>Periodo</th><th>Días</th><th>Tipo</th><th>Intereses</th><th aria-label="Detalle"></th></tr></thead>
              <tbody>
                @for (entry of shown(); track entry.id) {
                  <tr>
                    <td>{{ date(entry.date) }}</td>
                    <td class="loan-left muted">{{ entry.from && entry.to ? date(entry.from) + ' – ' + date(entry.to) : '—' }}</td>
                    <td>{{ entry.days ?? '—' }}</td>
                    <td>{{ ratesLabel(entry) }}</td>
                    <td class="privacy-sensitive">{{ money(entry.amount) }}</td>
                    <td><button type="button" class="link" (click)="open.set(entry)">Ver cálculo</button></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (!all() && list.length > shownCount) {
            <button type="button" class="button button--secondary" (click)="all.set(true)">Ver los {{ list.length }} cargos</button>
          }
        } @else {
          <p class="muted">Aún no hay intereses registrados.</p>
        }
      } @else {
        <p class="skeleton li-skeleton">&nbsp;</p>
      }
    </section>

    @if (open(); as entry) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="entry.name" icon="percent" (closed)="open.set(null)">
        <section class="txd-card">
          <p class="li-amount privacy-sensitive">{{ money(entry.amount) }}</p>
          <p class="muted small">Calculado por el préstamo; no se puede editar ni borrar. Si no coincide con el banco, corrige su origen (el tipo de la revisión o los movimientos) y se recalcula solo.</p>
        </section>
        @if (entry.from) {
          <section class="txd-card">
            <dl class="detail-list">
              <div><dt>Periodo</dt><dd>{{ date(entry.from) }} – {{ date(entry.to!) }}</dd></div>
              <div><dt>Días</dt><dd>{{ entry.days }}</dd></div>
              <div><dt>Capital medio</dt><dd class="privacy-sensitive">{{ amount(entry.average_balance) }}</dd></div>
              <div><dt>Tipo aplicado</dt><dd>
                @for (rate of entry.rates; track rate.from) {
                  <span class="li-rate">{{ percent(rate.rate) }} desde el {{ date(rate.from) }}</span>
                }
              </dd></div>
              <div><dt>Cálculo</dt><dd>{{ entry.accrual === 'monthly' ? 'Mensual (tipo / 12)' : 'Diario (días reales / 365, 366 en bisiesto)' }}</dd></div>
            </dl>
            <p class="muted small">
              {{ entry.accrual === 'monthly'
                ? 'Intereses = capital al inicio del periodo × tipo / 12, redondeados al céntimo.'
                : 'Intereses = capital de cada día × tipo / 36.500 (36.600 en años bisiestos), sumados para los días del periodo y redondeados al céntimo.' }}
            </p>
          </section>
        }
        <button dialog-actions type="button" class="button button--secondary" (click)="open.set(null)">Cerrar</button>
      </relay-catalog-dialog>
    }
  `,
  styles: `
    .card-header h2 .icon { width: 16px; height: 16px; color: var(--text-secondary); }
    .li-skeleton { height: 160px; }
    .li-amount { margin: 0; font-size: 24px; font-weight: var(--font-weight-medium); font-variant-numeric: tabular-nums; }
    .li-rate { display: block; }
    .detail-list { padding: 0; }
  `,
})
export class LoanInterest {
  private readonly loans = inject(Loans);
  readonly loanId = input.required<string>();
  readonly currency = input.required<string>();
  readonly version = input(0);
  protected readonly entries = signal<InterestEntry[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly open = signal<InterestEntry | null>(null);
  protected readonly all = signal(false);
  protected readonly shownCount = SHOWN;
  protected readonly shown = computed(() => (this.all() ? (this.entries() ?? []) : (this.entries() ?? []).slice(0, SHOWN)));
  protected readonly date = shortDate;
  protected readonly money = loanMoney;
  protected readonly percent = loanPercent;

  constructor() {
    effect(() => {
      const id = this.loanId();
      this.version();
      untracked(() => void this.load(id));
    });
  }

  protected amount(value: string | null): string {
    return loanAmount(value, this.currency());
  }

  protected ratesLabel(entry: InterestEntry): string {
    return entry.rates.length ? entry.rates.map((rate) => loanPercent(rate.rate)).join(' → ') : '—';
  }

  private async load(id: string): Promise<void> {
    this.error.set(null);
    try {
      const result = await this.loans.interestEntries(id);
      if (id === this.loanId()) this.entries.set(result.interest_entries);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
