import { Component, computed, input, signal } from '@angular/core';
import { ACCOUNT_TYPE_STYLE, type Account } from '../core/finance';

/** Institution logo, or the first letter tinted with the account type colour (classic _logo). */
@Component({
  selector: 'relay-account-logo',
  host: { '[class]': "'account-logo account-logo--' + size()" },
  template: `
    @if (shown(); as url) {
      <img [src]="url" alt="" loading="lazy" (error)="failed.set(url)" />
    } @else {
      <span class="letter-avatar" [style.--tone]="color()">{{ initial() }}</span>
    }
  `,
})
export class AccountLogo {
  readonly account = input.required<Pick<Account, 'name' | 'logo_url' | 'account_type'>>();
  readonly size = input<'sm' | 'md' | 'lg'>('sm');
  protected readonly failed = signal<string | null>(null);
  protected readonly shown = computed(() => {
    const url = this.account().logo_url;
    return url !== this.failed() ? url : null;
  });
  protected readonly initial = computed(() => this.account().name.trim().charAt(0).toUpperCase());
  protected readonly color = computed(() => ACCOUNT_TYPE_STYLE[this.account().account_type ?? '']?.color ?? '#737373');
}
