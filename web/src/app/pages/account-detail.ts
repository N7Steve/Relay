import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api, errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { ACCOUNT_TYPE_LABELS, type Account, Finance } from '../core/finance';
import { isoDate } from '../core/format';
import { Transactions } from '../core/transactions';
import { type BalancePoint, BalanceChart } from '../shared/balance-chart';
import { Icon } from '../shared/icon';
import { TransactionList } from '../shared/transaction-list';

type Range = '1m' | '3m' | '1y' | '5y';

const RANGES: { value: Range; label: string; days: number }[] = [
  { value: '1m', label: '1M', days: 30 },
  { value: '3m', label: '3M', days: 91 },
  { value: '1y', label: '1A', days: 365 },
  { value: '5y', label: '5A', days: 1826 },
];

interface BalancePage {
  balances: { date: string; currency: string; balance_cents: number }[];
  pagination: { total_pages: number };
}

@Component({
  selector: 'relay-account-detail',
  imports: [RouterLink, Icon, BalanceChart, TransactionList],
  template: `
    <a routerLink="/accounts" class="back-link"><relay-icon name="arrow-left" />Cuentas</a>

    @if (account(); as current) {
      <header class="page-header">
        <div class="account-title">
          @if (current.logo_url) {
            <img class="account-logo account-logo--lg" [src]="current.logo_url" alt="" width="44" height="44" />
          } @else {
            <span class="account-logo account-logo--lg account-logo--initial" aria-hidden="true">{{ current.name.charAt(0).toUpperCase() }}</span>
          }
          <div>
            <p class="eyebrow">{{ typeLabel() }}{{ current.institution_name ? ' · ' + current.institution_name : '' }}</p>
            <h1>{{ current.name }}</h1>
          </div>
        </div>
        <a class="button button--secondary" [href]="classic()">
          Abrir en Relay clásico <relay-icon name="external" />
        </a>
      </header>

      <section class="card">
        <header class="card-header">
          <h2>Saldo</h2>
          <div class="segmented segmented--small" role="radiogroup" aria-label="Periodo del gráfico">
            @for (option of ranges; track option.value) {
              <button type="button" role="radio" [attr.aria-checked]="range() === option.value"
                [class.active]="range() === option.value" (click)="range.set(option.value)">{{ option.label }}</button>
            }
          </div>
        </header>
        @if (balanceError(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }
        @if (points(); as data) {
          <relay-balance-chart [points]="data" [currency]="current.currency" [class.liability]="current.classification === 'liability'" />
        } @else {
          <p class="skeleton chart-skeleton">&nbsp;</p>
        }
      </section>

      <relay-transaction-list [accountId]="current.id" />
    } @else if (finance.accounts()) {
      <section class="card empty-state">
        <h1>No encontramos esta cuenta</h1>
        <p class="muted">Puede que no tengas acceso o que se haya eliminado.</p>
        <a class="button button--secondary" routerLink="/accounts">Volver a cuentas</a>
      </section>
    } @else {
      <p class="skeleton skeleton-title">&nbsp;</p>
      <p class="skeleton chart-skeleton">&nbsp;</p>
    }
  `,
})
export class AccountDetailPage {
  private readonly api = inject(Api);
  private readonly tx = inject(Transactions);
  protected readonly finance = inject(Finance);
  readonly id = input.required<string>();
  protected readonly ranges = RANGES;
  protected readonly range = signal<Range>('3m');
  protected readonly points = signal<BalancePoint[] | null>(null);
  protected readonly balanceError = signal<string | null>(null);

  protected readonly account = computed<Account | undefined>(() =>
    this.finance.accounts()?.find((account) => account.id === this.id()),
  );
  protected readonly typeLabel = computed(() => ACCOUNT_TYPE_LABELS[this.account()?.account_type ?? ''] ?? 'Cuenta');
  protected readonly classic = computed(() => classicUrl(`/accounts/${this.id()}`));

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    effect(() => {
      const id = this.id();
      const range = this.range();
      const currency = this.account()?.currency;
      this.tx.revision();
      if (!currency) return;
      untracked(() => void this.loadBalances(id, range, currency));
    });
  }

  private loading = 0;

  private async loadBalances(id: string, range: Range, currency: string): Promise<void> {
    const request = ++this.loading;
    const days = RANGES.find((option) => option.value === range)!.days;
    const today = new Date();
    const start = isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
    this.balanceError.set(null);
    try {
      const points: BalancePoint[] = [];
      for (let page = 1; page <= 20; page++) {
        const result = await this.api.get<BalancePage>('/balances', {
          account_id: id,
          start_date: start,
          currency,
          page,
          per_page: 100,
        });
        for (const balance of result.balances) points.push({ date: balance.date, cents: balance.balance_cents });
        if (page >= result.pagination.total_pages) break;
      }
      if (request !== this.loading) return;
      this.points.set(points.sort((a, b) => a.date.localeCompare(b.date)));
    } catch (err) {
      if (request === this.loading) this.balanceError.set(errorMessage(err));
    }
  }
}
