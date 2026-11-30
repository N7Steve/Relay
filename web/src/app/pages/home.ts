import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { Session } from '../core/session';
import { NAV } from '../layout/nav';
import { AccountRow } from '../shared/account-row';
import { Icon } from '../shared/icon';

@Component({
  selector: 'relay-home',
  imports: [RouterLink, AccountRow, Icon],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">{{ today }}</p>
        <h1>{{ greeting() }}</h1>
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

    @if (finance.error(); as error) {
      <p class="alert alert--error" role="alert">{{ message(error) }}</p>
    }

    <section class="hero card" aria-label="Patrimonio neto">
      <p class="label">Patrimonio neto</p>
      @if (finance.balanceSheet(); as sheet) {
        <p class="hero-value">{{ sheet.net_worth.formatted }}</p>
        <div class="hero-split">
          <div>
            <p class="label">Activos</p>
            <p class="figure figure--positive">{{ sheet.assets.formatted }}</p>
          </div>
          <div>
            <p class="label">Deudas</p>
            <p class="figure figure--debt">{{ sheet.liabilities.formatted }}</p>
          </div>
        </div>
      } @else {
        <p class="hero-value skeleton">&nbsp;</p>
        <div class="hero-split">
          <p class="figure skeleton">&nbsp;</p>
          <p class="figure skeleton">&nbsp;</p>
        </div>
      }
    </section>

    <div class="grid-2">
      <section class="card">
        <header class="card-header">
          <h2>Cuentas</h2>
          <a routerLink="/accounts" class="link">Ver todas <relay-icon name="arrow-right" /></a>
        </header>
        @if (finance.accounts(); as accounts) {
          @if (accounts.length === 0) {
            <p class="muted">Todavía no tienes cuentas.</p>
          }
          <div class="list">
            @for (account of topAccounts(); track account.id) {
              <relay-account-row [account]="account" />
            }
          </div>
        } @else {
          <div class="list">
            @for (row of [1, 2, 3, 4]; track row) {
              <p class="skeleton skeleton-row">&nbsp;</p>
            }
          </div>
        }
      </section>

      <section class="card card--accent">
        <header class="card-header">
          <h2><relay-icon name="sparkles" />Relay web</h2>
          <span class="badge">Fase 2</span>
        </header>
        <p class="muted">
          La nueva interfaz convive con Relay clásico: misma cuenta, mismos datos y misma sesión.
          Las secciones marcadas como <em>pronto</em> se abren todavía en la versión clásica.
        </p>
        <ul class="checklist">
          @for (item of nav; track item.path) {
            <li [class.done]="item.ready">
              <span class="check" aria-hidden="true">{{ item.ready ? '✓' : '·' }}</span>
              {{ item.label }}
            </li>
          }
        </ul>
      </section>
    </div>
  `,
})
export class HomePage {
  protected readonly finance = inject(Finance);
  private readonly session = inject(Session);
  protected readonly nav = NAV;
  protected readonly message = errorMessage;
  protected readonly today = new Intl.DateTimeFormat('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());

  protected readonly greeting = computed(() => {
    const hour = new Date().getHours();
    const salute = hour < 6 ? 'Buenas noches' : hour < 13 ? 'Buenos días' : hour < 21 ? 'Buenas tardes' : 'Buenas noches';
    const name = this.session.user()?.first_name;
    return name ? `${salute}, ${name}` : salute;
  });

  /** The largest balances first, assets and debts alike. */
  protected readonly topAccounts = computed(() =>
    [...(this.finance.accounts() ?? [])]
      .sort((a, b) => Math.abs(b.balance_cents) - Math.abs(a.balance_cents))
      .slice(0, 6),
  );

  constructor() {
    void this.finance.refresh();
  }
}
