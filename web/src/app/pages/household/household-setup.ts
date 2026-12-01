import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { errorMessage } from '../../core/api';
import { Finance } from '../../core/finance';
import { type HouseholdSetup, Households, MAX_SHARE_WEIGHT, type MemberRow, memberRows, membersError, sharePercents } from '../../core/household';
import { Icon } from '../../shared/icon';

/** Classic /accounts/:id/household?setup: who shares an account and how its expenses divide. */
@Component({
  selector: 'relay-household-setup',
  imports: [FormsModule, RouterLink, Icon],
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; max-width: 720px; }
    h2 { font-size: 16px; font-weight: var(--font-weight-medium); }
    form { display: flex; flex-direction: column; gap: 12px; }
    .rows { display: flex; flex-direction: column; gap: 4px; padding: 4px; border-radius: 12px; background-color: var(--color-surface-inset); }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-radius: 8px;
      background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
    .row-name { display: flex; flex-direction: column; min-width: 0; font-size: 14px; }
    .row-name strong { font-weight: var(--font-weight-medium); }
    .row-controls { display: flex; align-items: center; gap: 12px; }
    .weight { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-secondary); }
    .weight input { width: 64px; padding: 4px 8px; border: 1px solid var(--border-secondary); border-radius: 8px; font-size: 14px;
      color: var(--text-primary); background-color: var(--color-container); }
    .weight input:disabled { opacity: 0.5; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
    .skeleton-row { height: 54px; }
  `,
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Hogar</p>
        <h1>Configurar hogar</h1>
        @if (setup(); as data) {
          <p class="muted">{{ data.account_name }}</p>
        } @else {
          <p class="muted skeleton skeleton-inline">&nbsp;</p>
        }
      </div>
      @if (setup()?.household) {
        <a class="button button--secondary" routerLink="/household" [queryParams]="{ account: id() }"><relay-icon name="arrow-left" />Hogar</a>
      } @else {
        <a class="button button--secondary" [routerLink]="['/accounts', id()]"><relay-icon name="arrow-left" />Cuenta</a>
      }
    </header>

    @if (setup() && !setup()!.household) {
      <p class="alert alert--info"><relay-icon name="info" />Esta cuenta aún no es una cuenta del hogar. Elige quién la comparte para
        repartir sus gastos y registrar aportaciones.</p>
    }
    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }
    @if (notice(); as message) {
      <p class="alert alert--ok" role="status"><relay-icon name="circle-check" />{{ message }}</p>
    }

    <section class="card">
      <header>
        <h2>Miembros del hogar</h2>
        <p class="muted small">Los miembros deben ser propietarios de la cuenta o tenerla compartida. Los permisos no cambian.</p>
      </header>

      @if (setup(); as data) {
        <form (ngSubmit)="save()">
          <div class="rows">
            @for (row of rows(); track row.user_id; let index = $index) {
              <div class="row">
                <span class="row-name">
                  <strong [id]="'household-member-' + index">{{ row.name }}</strong>
                  <span class="muted small">{{ percents().get(row.user_id) ?? 'No comparte la cuenta' }}</span>
                </span>
                <span class="row-controls">
                  <label class="weight">Al mes
                    <input type="text" inputmode="decimal" placeholder="—" [name]="'monthly-' + index" autocomplete="off"
                      [attr.aria-label]="'Aportación mensual pactada de ' + row.name" [disabled]="!data.capabilities.write || !row.selected"
                      [ngModel]="row.monthly" (ngModelChange)="update(index, { monthly: $event })" />
                  </label>
                  <label class="weight">Peso
                    <input type="number" min="1" [max]="maxWeight" step="1" [name]="'weight-' + index" autocomplete="off"
                      [attr.aria-labelledby]="'household-member-' + index" [disabled]="!data.capabilities.write || !row.selected"
                      [ngModel]="row.weight" (ngModelChange)="update(index, { weight: +$event })" />
                  </label>
                  <input type="checkbox" class="txd-switch" [name]="'selected-' + index" [attr.aria-labelledby]="'household-member-' + index"
                    [disabled]="!data.capabilities.write" [ngModel]="row.selected" (ngModelChange)="update(index, { selected: $event })" />
                </span>
              </div>
            } @empty {
              <p class="muted small">Nadie más tiene acceso a esta cuenta. Compártela primero desde la cuenta.</p>
            }
          </div>
          <p class="muted small">Activa a las personas que comparten esta cuenta. Los pesos dividen cada gasto (1 y 1 = partes iguales).
            «Al mes» es lo que cada uno se compromete a aportar al fondo común; Hogar muestra cada mes cuánto le falta.
            Sin importe, se compara con quien más haya aportado.
            Al menos dos miembros; sin ninguno, la cuenta deja de ser del hogar.</p>
          @if (!data.capabilities.write) {
            <p class="muted small">Necesitas control total de esta cuenta para gestionar el hogar.</p>
          }
          <div class="actions">
            @if (validation(); as message) {
              <span class="form-error">{{ message }}</span>
            }
            <button type="submit" class="button button--primary" [disabled]="!data.capabilities.write || !!validation() || saving()">
              @if (saving()) {
                <relay-icon name="loader-circle" class="spin" />
              }
              Guardar miembros
            </button>
          </div>
        </form>
      } @else if (!error()) {
        <div class="rows">
          @for (row of [1, 2, 3]; track row) {
            <p class="skeleton skeleton-row"></p>
          }
        </div>
      }
    </section>
  `,
})
export class HouseholdSetupPage {
  private readonly households = inject(Households);
  private readonly finance = inject(Finance);
  private readonly router = inject(Router);
  readonly id = input.required<string>();
  protected readonly maxWeight = MAX_SHARE_WEIGHT;
  protected readonly setup = signal<HouseholdSetup | null>(null);
  protected readonly rows = signal<MemberRow[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly percents = computed(() => sharePercents(this.rows()));
  protected readonly validation = computed(() => membersError(this.rows()));

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  protected update(index: number, change: Partial<MemberRow>): void {
    this.rows.update((rows) => rows.map((row, position) => (position === index ? { ...row, ...change } : row)));
  }

  protected async save(): Promise<void> {
    if (this.validation()) return;
    this.saving.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const setup = await this.households.setMembers(this.id(), this.rows());
      this.apply(setup);
      // The Hogar rail item and the sidebar follow the household flag.
      void this.finance.refresh();
      if (setup.household) {
        await this.router.navigate(['/household'], { queryParams: { account: setup.account_id } });
      } else {
        this.notice.set('Miembros del hogar guardados');
      }
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  private async load(id: string): Promise<void> {
    this.setup.set(null);
    this.error.set(null);
    try {
      this.apply(await this.households.setup(id));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private apply(setup: HouseholdSetup): void {
    this.setup.set(setup);
    this.rows.set(memberRows(setup));
  }
}
