import { Component, computed, inject, signal } from '@angular/core';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { AccountRow } from '../shared/account-row';
import { Icon } from '../shared/icon';

type Filter = 'all' | 'asset' | 'liability';

@Component({
  selector: 'relay-accounts',
  imports: [AccountRow, Icon],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">{{ count() }} cuentas</p>
        <h1>Cuentas</h1>
      </div>
      <button
        type="button"
        class="button button--secondary"
        (click)="finance.refresh()"
        [disabled]="finance.loading()"
      >
        <relay-icon name="refresh" [class.spin]="finance.loading()" />Actualizar
      </button>
    </header>

    <div class="segmented" role="tablist" aria-label="Filtrar cuentas">
      @for (option of filters; track option.value) {
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="filter() === option.value"
          [class.active]="filter() === option.value"
          (click)="filter.set(option.value)"
        >
          {{ option.label }}
        </button>
      }
    </div>

    @if (finance.error(); as error) {
      <p class="alert alert--error" role="alert">{{ message(error) }}</p>
    }

    @if (finance.accounts() === null) {
      <section class="card">
        @for (row of [1, 2, 3, 4, 5]; track row) {
          <p class="skeleton skeleton-row">&nbsp;</p>
        }
      </section>
    } @else {
      @for (group of groups(); track group.type) {
        <section class="card">
          <header class="card-header">
            <h2>{{ group.label }}</h2>
            <span class="badge">{{ group.accounts.length }}</span>
          </header>
          <div class="list">
            @for (account of group.accounts; track account.id) {
              <relay-account-row [account]="account" />
            }
          </div>
        </section>
      } @empty {
        <p class="muted">No hay cuentas en esta vista.</p>
      }
    }
  `,
})
export class AccountsPage {
  protected readonly finance = inject(Finance);
  protected readonly message = errorMessage;
  protected readonly filter = signal<Filter>('all');
  protected readonly filters: { value: Filter; label: string }[] = [
    { value: 'all', label: 'Todas' },
    { value: 'asset', label: 'Activos' },
    { value: 'liability', label: 'Deudas' },
  ];
  protected readonly groups = computed(() => {
    const filter = this.filter();
    return this.finance
      .groups()
      .filter((group) => filter === 'all' || group.classification === filter);
  });
  protected readonly count = computed(() => this.finance.accounts()?.length ?? 0);

  constructor() {
    void this.finance.refresh();
  }
}
