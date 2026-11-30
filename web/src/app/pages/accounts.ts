import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { AccountRow } from '../shared/account-row';
import { Icon } from '../shared/icon';
import { AccountFormDialog } from './accounts/account-form';
import { TabIndicator } from '../shared/tab-indicator';

type Filter = 'all' | 'asset' | 'liability';

@Component({
  selector: 'relay-accounts',
  imports: [AccountRow, Icon, AccountFormDialog, TabIndicator],
  styles: `
    .page-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  `,
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">{{ count() }} cuentas</p>
        <h1>Cuentas</h1>
      </div>
      <div class="page-actions">
        <button
          type="button"
          class="button button--secondary"
          (click)="finance.refresh()"
          [disabled]="finance.loading()"
        >
          <relay-icon name="refresh" [class.spin]="finance.loading()" />Actualizar
        </button>
        <button type="button" class="button button--primary" (click)="creating.set(true)"><relay-icon name="plus" />Nueva cuenta</button>
      </div>
    </header>
    @if (creating()) {
      <relay-account-form animate.leave="motion-dialog-leave" (saved)="created($event)" (closed)="creating.set(false)" />
    }

    <div class="segmented" role="tablist" aria-label="Filtrar cuentas" relayTabIndicator>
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
  private readonly router = inject(Router);
  protected readonly message = errorMessage;
  protected readonly creating = signal(false);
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

  protected async created(id: string): Promise<void> {
    this.creating.set(false);
    await this.finance.refresh();
    void this.router.navigate(['/accounts', id]);
  }
}
