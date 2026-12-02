import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { ACCOUNT_TYPE_STYLE, type Account, type AccountGroup, Finance, groupAccounts, groupDisplayTotal } from '../core/finance';
import { formatMoney } from '../core/format';
import { Disclosures, storedSignal } from '../core/prefs';
import { Session } from '../core/session';
import { AccountLogo } from '../shared/account-logo';
import { Icon } from '../shared/icon';
import { TabIndicator } from '../shared/tab-indicator';

type Tab = 'all' | 'asset' | 'liability';

/** Second sidebar: the user's accounts by type and, for family managers, the family's. */
@Component({
  selector: 'relay-accounts-panel',
  imports: [NgTemplateOutlet, RouterLink, RouterLinkActive, Icon, AccountLogo, TabIndicator],
  template: `
    <div class="tabs" role="tablist" aria-label="Cuentas" relayTabIndicator>
      @for (option of tabs; track option.value) {
        <button type="button" role="tab" class="tab" [class.active]="tab() === option.value"
          [attr.aria-selected]="tab() === option.value" (click)="tab.set(option.value)">{{ option.label }}</button>
      }
    </div>

    @if (finance.accounts() === null) {
      @for (row of [1, 2, 3, 4, 5]; track row) {
        <div class="side-skeleton"><span class="skeleton-dot"></span><span class="skeleton skeleton-line"></span></div>
      }
    }

    @for (group of groups(); track group.type; let last = $last) {
      <section class="side-group" [class.side-group--last]="last">
        <button type="button" class="disclosure" [attr.aria-expanded]="open.isOpen(tab() + ':' + group.type)"
          (click)="open.toggle(tab() + ':' + group.type)">
          <span class="disclosure-title">
            <relay-icon name="chevron-right" class="disclosure-chevron" />
            <relay-icon [name]="groupIcon(group)" class="disclosure-icon" />
            <span>{{ group.label }}</span>
          </span>
          <span class="disclosure-total privacy-sensitive">{{ total(group) }}</span>
        </button>
        @if (open.isOpen(tab() + ':' + group.type)) {
          <div class="side-accounts motion-expand" animate.leave="motion-collapse">
            @for (account of group.accounts; track account.id) {
              <ng-container *ngTemplateOutlet="row; context: { $implicit: account }" />
            }
          </div>
        }
      </section>
    }

    @if (family().length && session.user()?.show_family_accounts !== false) {
      <section class="side-family">
        <header class="side-family-header">
          <h2>Familia</h2>
          <a routerLink="/family" (click)="navigate.emit()">Gestionar</a>
        </header>
        @for (member of family(); track member.name; let index = $index) {
          <div class="side-member">
            <button type="button" class="disclosure" [attr.aria-expanded]="open.isOpen('family:' + member.name)"
              (click)="open.toggle('family:' + member.name)">
              <span class="disclosure-title">
                <relay-icon name="chevron-right" class="disclosure-chevron" />
                <relay-icon name="user" class="disclosure-icon" />
                <span class="truncate">{{ member.name }}</span>
              </span>
            </button>
            @if (open.isOpen('family:' + member.name)) {
              <div class="side-accounts motion-expand" animate.leave="motion-collapse">
                @for (account of member.accounts; track account.id) {
                  <ng-container *ngTemplateOutlet="row; context: { $implicit: account }" />
                }
              </div>
            }
          </div>
        }
      </section>
    }

    <ng-template #row let-account>
      <a class="side-account" [routerLink]="['/accounts', account.id]" routerLinkActive="active" (click)="navigate.emit()">
        <relay-account-logo [account]="account" />
        <span class="side-account-main">
          <span class="side-account-name">
            <strong>{{ account.name }}</strong>
            @if (account.shared || account.household) {
              <relay-icon name="users" class="tiny-icon" title="Compartida" />
            }
          </span>
          <span class="side-account-sub">
            <span class="truncate">{{ account.subtype_label || typeLabel(account) }}</span>
            @if (account.excluded_from_net_worth) {
              <relay-icon name="info" class="tiny-icon" title="No resta del patrimonio neto" />
            } @else if (account.finance_share && account.finance_share < 1) {
              <span class="side-share privacy-sensitive" [title]="'En tu patrimonio cuenta tu parte del hogar: ' + shareMoney(account)">tu parte {{ sharePercent(account) }}</span>
            }
          </span>
        </span>
        <span class="side-account-figures">
          <strong class="privacy-sensitive">{{ money(account) }}</strong>
          @if (account.sparkline?.percent !== null && account.sparkline?.percent !== undefined) {
            <span class="side-trend" [attr.data-tone]="account.sparkline.tone">
              <span>{{ percent(account.sparkline.percent) }}</span>
            </span>
          }
        </span>
      </a>
    </ng-template>
  `,
})
export class AccountsPanel {
  protected readonly finance = inject(Finance);
  protected readonly session = inject(Session);
  /** Emitted when an account is opened (closes the mobile drawer). */
  readonly navigate = output<void>();
  protected readonly tab = storedSignal<Tab>('sidebar-tab', 'all');
  protected readonly open = new Disclosures('sidebar-groups');
  protected readonly tabs: { value: Tab; label: string }[] = [
    { value: 'all', label: 'Todo' },
    { value: 'asset', label: 'Activos' },
    { value: 'liability', label: 'Deudas' },
  ];

  protected readonly groups = computed(() => {
    const tab = this.tab();
    const accounts = (this.finance.accounts() ?? []).filter(
      (account) => !account.archived && account.status !== 'disabled' && (tab === 'all' || account.classification === tab),
    );
    return groupAccounts(accounts);
  });

  /** Members' accounts by owner, names in alphabetical order. */
  protected readonly family = computed(() => {
    const members = new Map<string, Account[]>();
    for (const account of this.finance.familyAccounts()) {
      const name = account.owner?.name ?? 'Sin propietario';
      members.set(name, [...(members.get(name) ?? []), account]);
    }
    return [...members.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'es', { sensitivity: 'base' }))
      .map(([name, accounts]) => ({ name, accounts }));
  });

  protected groupIcon(group: AccountGroup): string {
    return ACCOUNT_TYPE_STYLE[group.type]?.icon ?? 'wallet';
  }

  protected total(group: AccountGroup): string {
    const currency = this.session.family()?.currency ?? group.accounts[0]?.currency ?? 'EUR';
    return formatMoney(groupDisplayTotal(group, currency), currency);
  }

  protected money(account: Account): string {
    return formatMoney(account.balance_cents, account.currency);
  }

  protected typeLabel(account: Account): string {
    return account.account_type ?? '';
  }

  protected sharePercent(account: Account): string {
    return `${Math.round((account.finance_share ?? 1) * 100)} %`;
  }

  protected shareMoney(account: Account): string {
    return formatMoney(Math.round(account.balance_cents * (account.finance_share ?? 1)), account.currency);
  }

  /** Classic format: one decimal, no plus sign ("7.8%", "-13.7%"). */
  protected percent(value: number): string {
    return `${value.toFixed(1)}%`;
  }
}
