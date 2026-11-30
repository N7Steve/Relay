import { Component, computed, input } from '@angular/core';
import { classicUrl } from '../core/classic';
import type { Account } from '../core/finance';

/** One account with its logo or initial and its balance in its own currency. */
@Component({
  selector: 'relay-account-row',
  template: `
    <a class="account-row" [href]="href()" [title]="'Abrir ' + account().name + ' en Relay clásico'">
      @if (account().logo_url; as logo) {
        <img class="account-logo" [src]="logo" alt="" loading="lazy" width="32" height="32" />
      } @else {
        <span class="account-logo account-logo--initial" aria-hidden="true">{{ initial() }}</span>
      }
      <span class="account-name">
        <strong>{{ account().name }}</strong>
        @if (account().institution_name) {
          <small>{{ account().institution_name }}</small>
        }
      </span>
      <span class="amount" [class.amount--debt]="account().classification === 'liability'">
        {{ account().balance }}
      </span>
    </a>
  `,
})
export class AccountRow {
  readonly account = input.required<Account>();
  protected readonly initial = computed(() => this.account().name.trim().charAt(0).toUpperCase());
  protected readonly href = computed(() => classicUrl(`/accounts/${this.account().id}`));
}
