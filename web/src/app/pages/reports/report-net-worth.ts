import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { ACCOUNT_TYPE_LABELS, ACCOUNT_TYPE_STYLE } from '../../core/finance';
import { formatMoney } from '../../core/format';
import type { NetWorthGroup, NetWorthSnapshot } from '../../core/reports';
import { type BalancePoint, BalanceChart } from '../../shared/balance-chart';
import { Icon } from '../../shared/icon';
import { amount, money, percent } from './format';
import { REPORT_SECTION_STYLES } from './section-styles';

/** Net worth now and over the period, with assets and debts by type. */
@Component({
  selector: 'relay-report-net-worth',
  imports: [NgTemplateOutlet, Icon, BalanceChart],
  template: `
    <div class="mini-totals mini-totals--big">
      @if (snapshot(); as now) {
        <div><span>Patrimonio actual</span><strong class="privacy-sensitive" [class.amount--debt]="Number(now.net_worth.amount) < 0">{{ money(now.net_worth) }}</strong></div>
        <div><span>Activos</span><strong class="amount--income privacy-sensitive">{{ money(now.assets) }}</strong></div>
        @if (hasDebts(now)) {
          <div><span>Deudas</span><strong class="amount--debt privacy-sensitive">{{ money(now.liabilities) }}</strong></div>
        }
      } @else {
        @for (i of [1, 2, 3]; track i) {<div><p class="skeleton skeleton-line"></p><p class="skeleton skeleton-line short"></p></div>}
      }
      <div><span>Cambio en el gráfico</span>
        @if (netWorthChange(); as change) {
          <strong class="privacy-sensitive" [class.amount--income]="change.cents > 0" [class.amount--debt]="change.cents < 0">{{ change.text }}</strong>
        } @else {
          <p class="skeleton skeleton-line short"></p>
        }
      </div>
    </div>
    @if (series(); as line) {
      <relay-balance-chart [points]="line.points" [currency]="line.currency" [tone]="netWorthTone()" />
    } @else {
      <p class="skeleton chart-skeleton"></p>
    }
    @if (snapshot(); as now) {
      @if (hasDebts(now) && Number(now.assets.amount) + Number(now.liabilities.amount) > 0) {
        <div class="balance-split" aria-hidden="true">
          <span class="balance-split-assets" [style.flex-grow]="Number(now.assets.amount)"></span>
          <span class="balance-split-debts" [style.flex-grow]="Number(now.liabilities.amount)"></span>
        </div>
      }
      <div class="nw-groups" [class.nw-groups--single]="!hasDebts(now)">
        <div>
          <h3 class="group-title"><span class="dot dot--in"></span>Activos</h3>
          @for (group of now.asset_groups ?? []; track group.key) {
            <ng-container *ngTemplateOutlet="nwGroup; context: { group: group, total: now.assets.amount, currency: now.currency }" />
          } @empty {
            <p class="muted small">Sin activos.</p>
          }
        </div>
        @if (hasDebts(now)) {
          <div>
            <h3 class="group-title"><span class="dot dot--out"></span>Deudas</h3>
            @for (group of now.liability_groups ?? []; track group.key) {
              <ng-container *ngTemplateOutlet="nwGroup; context: { group: group, total: now.liabilities.amount, currency: now.currency }" />
            } @empty {
              <p class="muted small">Sin deudas.</p>
            }
          </div>
        }
      </div>
    }

    <ng-template #nwGroup let-group="group" let-total="total" let-currency="currency">
      <div class="nw-row" [style.--tone]="groupColor(group)">
        <span class="cat-icon"><relay-icon [name]="groupIcon(group)" /></span>
        <span class="count-name">
          <strong class="truncate">{{ groupName(group) }}</strong>
          <small class="muted">{{ group.accounts_count }} {{ group.accounts_count === 1 ? 'cuenta' : 'cuentas' }} · {{ share(group.total, total) }}</small>
        </span>
        <span class="breakdown-bar"><span [style.width.%]="shareValue(group.total, total)" [style.background-color]="groupColor(group)"></span></span>
        <span class="breakdown-amount privacy-sensitive">{{ amount(group.total, currency) }}</span>
      </div>
    </ng-template>
  `,
  styles: [
    REPORT_SECTION_STYLES,
    `
      .balance-split { display: flex; height: 10px; gap: 3px; overflow: hidden; border-radius: 999px; }
      .balance-split-assets { background-color: var(--amount-in); }
      .balance-split-debts { background-color: var(--amount-out); }
      .dot { width: 8px; height: 8px; border-radius: 999px; }
      .dot--in { background-color: var(--amount-in); }
      .dot--out { background-color: var(--amount-out); }
      .nw-groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); gap: 12px 32px; }
      .nw-groups--single { grid-template-columns: minmax(0, 1fr); }
      .nw-groups > div { display: flex; flex-direction: column; gap: 4px; }
      .nw-groups .group-title { margin-bottom: 4px; }
      .nw-row { display: grid; grid-template-columns: 32px minmax(8rem, 1fr) minmax(3rem, 0.8fr) minmax(7rem, auto); align-items: center; gap: 12px;
        padding: 8px 0; border-bottom: 1px solid var(--border-secondary); }
      .nw-row:last-child { border-bottom: 0; }
      .count-name { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
      .count-name strong { font-weight: var(--font-weight-medium); }
      .count-name small { font-size: 12px; }
      @media (max-width: 760px) {
        .nw-row { grid-template-columns: 32px 1fr auto; }
        .nw-row .breakdown-bar { display: none; }
      }
    `,
  ],
})
export class ReportNetWorth {
  readonly snapshot = input.required<NetWorthSnapshot | null>();
  readonly series = input.required<{ points: BalancePoint[]; currency: string } | null>();
  protected readonly Number = Number;
  protected readonly amount = amount;
  protected readonly money = money;

  protected readonly netWorthChange = computed(() => {
    const series = this.series();
    if (!series || series.points.length < 2) return null;
    const cents = series.points.at(-1)!.cents - series.points[0].cents;
    return { cents, text: formatMoney(cents, series.currency, { sign: true }) };
  });
  protected readonly netWorthTone = computed(() => {
    const cents = this.netWorthChange()?.cents ?? 0;
    return cents > 0 ? 'positive' : cents < 0 ? 'negative' : 'neutral';
  });

  /** Without liabilities the net worth section leaves the debts out. */
  protected hasDebts(snapshot: NetWorthSnapshot): boolean {
    return Number(snapshot.liabilities.amount) !== 0 || (snapshot.liability_groups?.length ?? 0) > 0;
  }

  protected groupColor(group: NetWorthGroup): string {
    return group.color || ACCOUNT_TYPE_STYLE[group.key]?.color || 'var(--color-gray-400)';
  }

  protected groupName(group: NetWorthGroup): string {
    return ACCOUNT_TYPE_LABELS[group.key] ?? group.name;
  }

  protected groupIcon(group: NetWorthGroup): string {
    return ACCOUNT_TYPE_STYLE[group.key]?.icon ?? 'wallet';
  }

  protected shareValue(value: string, total: string): number {
    const sum = Number(total);
    return sum > 0 ? Math.min(100, (Number(value) / sum) * 100) : 0;
  }

  protected share(value: string, total: string): string {
    return percent(String(this.shareValue(value, total)));
  }
}
