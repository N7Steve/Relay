import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api';
import type { Account } from '../../core/finance';
import { shortDate } from '../../core/format';
import { Icon } from '../../shared/icon';
import { CatalogDialog } from '../settings/catalog-dialog';
import { ConfirmDialog } from '../settings/confirm-dialog';
import { Feedback } from '../settings/shared';
import { Callout } from '../settings/ui';
import { AccountsApi, type AccountDetails, type HoldingRow, type TradeRow } from './api';
import { centsToInput, parseAmount } from './options';
import { money } from './valuations';

export function quantity(value: string | number | null | undefined): string {
  return Number(value ?? 0).toLocaleString('es-ES', { maximumFractionDigits: 8 });
}

/** Unrealized gain of a holding against its cost basis, or null when the cost is unknown. */
export function holdingReturn(holding: Pick<HoldingRow, 'amount' | 'avg_cost' | 'qty'>): { value: number; percent: number | null } | null {
  if (holding.avg_cost === null || holding.amount === null) return null;
  const cost = Number(holding.avg_cost) * Number(holding.qty);
  const value = Number(holding.amount) - cost;
  return { value, percent: cost ? (value / cost) * 100 : null };
}

const COST_SOURCES: Record<string, string> = { manual: 'fijado a mano', calculated: 'desde operaciones', provider: 'desde el banco' };

/** "1.234,5 %" with one decimal. */
export function percent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
}

/**
 * Current positions of an investment or crypto account (classic holdings),
 * with the holding detail: cost basis, security, trade history and deletion.
 */
@Component({
  selector: 'relay-account-holdings',
  imports: [FormsModule, Icon, CatalogDialog, ConfirmDialog, Callout],
  styles: `
    :host { display: block; }
    .row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px; width: 100%; padding: 12px 16px; border: 0;
      border-bottom: 1px solid var(--border-primary); text-align: left; font: inherit; color: inherit; background: transparent; cursor: pointer; }
    .row:last-child { border-bottom: 0; }
    .row:hover { background-color: var(--color-container-inset); }
    .row--static { cursor: default; }
    .row--static:hover { background: transparent; }
    .mark { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 999px; font-size: 11px; font-weight: var(--font-weight-semibold);
      color: var(--color-blue-500); background-color: color-mix(in oklab, var(--color-blue-500) 12%, transparent); }
    .main { display: flex; flex-direction: column; min-width: 0; }
    .main strong { overflow: hidden; font-size: 14px; font-weight: var(--font-weight-medium); text-overflow: ellipsis; white-space: nowrap; }
    .main small, .side small { font-size: 12.5px; color: var(--text-secondary); }
    .side { display: flex; flex-direction: column; align-items: flex-end; }
    .side strong { font-variant-numeric: tabular-nums; }
    .up { color: var(--amount-in); }
    .down { color: var(--amount-out); }
    .facts { display: flex; flex-direction: column; gap: 8px; }
    .fact { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 14px; }
    .fact dt { color: var(--text-secondary); }
    .fact dd { display: inline-flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; }
    .fact dd small { color: var(--text-secondary); font-size: 12px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .hint { font-size: 12.5px; color: var(--text-secondary); }
    .inline { display: flex; justify-content: flex-end; gap: 8px; }
    .history { display: flex; flex-direction: column; gap: 8px; font-size: 13.5px; }
    .history small { display: block; color: var(--text-secondary); font-size: 12px; text-transform: uppercase; }
    .setting { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .setting strong { display: block; font-size: 14px; font-weight: var(--font-weight-medium); }
  `,
  template: `
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }
    <section class="card card--flush">
      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }
      @if (rows(); as list) {
        @for (holding of list; track holding.id) {
          @let gain = gainOf(holding);
          <button type="button" class="row" (click)="open(holding)">
            <span class="mark" aria-hidden="true">{{ (holding.ticker || holding.name || '?').slice(0, 4) }}</span>
            <span class="main">
              <strong>{{ holding.name }}</strong>
              <small>{{ holding.ticker }} · {{ qty(holding.qty) }} × {{ money(holding.price, holding.currency) }}{{ holding.weight ? ' · ' + pct(Number(holding.weight)) : '' }}</small>
            </span>
            <span class="side">
              <strong class="privacy-sensitive">{{ holding.amount === null ? 'Sin precio' : money(holding.amount, holding.currency) }}</strong>
              @if (gain) {
                <small [class.up]="gain.value > 0" [class.down]="gain.value < 0">{{ signed(gain.value, holding.currency) }} ({{ pct(gain.percent) }})</small>
              }
            </span>
          </button>
        } @empty {
          <p class="empty-list muted">Esta cuenta no tiene posiciones.</p>
        }
        @if (cash() !== null) {
          <div class="row row--static">
            <span class="mark" aria-hidden="true"><relay-icon name="wallet" /></span>
            <span class="main"><strong>Efectivo</strong><small>Saldo de la cuenta que no está invertido</small></span>
            <span class="side"><strong class="privacy-sensitive">{{ money(cash(), account().currency) }}</strong></span>
          </div>
        }
      } @else {
        @for (row of [1, 2, 3]; track row) {
          <p class="skeleton skeleton-row">&nbsp;</p>
        }
      }
    </section>

    @if (selected(); as holding) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="holding.name" icon="chart-line" tone="var(--color-blue-500)" (closed)="selected.set(null)">
        @if (feedback.error(); as message) {
          <relay-callout kind="danger">{{ message }}</relay-callout>
        }
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="info" />Resumen</h3>
          <dl class="facts">
            <div class="fact">
              <dt>Valor</dt>
              <dd>{{ holding.ticker }}
                @if (holding.security_remapped && details().linked) {
                  <small>(originalmente {{ holding.provider_ticker }})</small><relay-icon name="lock" />
                }
                @if (writable()) {
                  <button type="button" class="icon-button" aria-label="Cambiar el valor" title="Cambiar el valor" (click)="remapping.set(!remapping())"><relay-icon name="pencil" /></button>
                }
              </dd>
            </div>
            @if (remapping()) {
              <label class="form-field">
                <span class="form-field__label">Ticker del valor correcto</span>
                <input class="form-field__input" name="ticker" placeholder="Ej. VWCE o VWCE|XETR" [(ngModel)]="ticker" />
              </label>
              <div class="inline">
                <button type="button" class="button button--secondary button--small" (click)="remapping.set(false)">Cancelar</button>
                <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || !ticker.trim()" (click)="remap(holding)">Cambiar valor</button>
              </div>
            }
            <div class="fact"><dt>Precio de mercado</dt><dd>{{ money(holding.price, holding.currency) }}</dd></div>
            <div class="fact"><dt>Cantidad</dt><dd>{{ qty(holding.qty) }}</dd></div>
            <div class="fact"><dt>Peso en la cartera</dt><dd>{{ holding.weight ? pct(Number(holding.weight)) : '—' }}</dd></div>
            <div class="fact">
              <dt>Coste medio</dt>
              <dd>{{ holding.avg_cost === null ? 'Desconocido' : money(holding.avg_cost, holding.currency) }}
                @if (holding.cost_basis_locked) {
                  <relay-icon name="lock" />
                }
                @if (holding.cost_basis_source) {
                  <small>({{ sourceLabel(holding) }})</small>
                }
                @if (writable() && Number(holding.qty) > 0) {
                  <button type="button" class="icon-button" aria-label="Editar el coste" title="Editar el coste" (click)="startCost(holding)"><relay-icon name="pencil" /></button>
                }
              </dd>
            </div>
            @if (cost(); as draft) {
              <p class="hint">Coste total de {{ qty(holding.qty) }} {{ holding.ticker }}:</p>
              <div class="grid">
                <label class="form-field">
                  <span class="form-field__label">Coste total ({{ holding.currency }})</span>
                  <input class="form-field__input" name="total" inputmode="decimal" [ngModel]="draft.total" (ngModelChange)="setTotal(holding, $event)" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">O por acción</span>
                  <input class="form-field__input" name="per-share" inputmode="decimal" [ngModel]="draft.perShare" (ngModelChange)="setPerShare(holding, $event)" />
                </label>
              </div>
              <div class="inline">
                <button type="button" class="button button--secondary button--small" (click)="cost.set(null)">Cancelar</button>
                <button type="button" class="button button--primary button--small" [disabled]="feedback.busy() || !draft.total.trim()"
                  (click)="holding.avg_cost === null ? saveCost(holding) : overwriting.set(true)">Guardar</button>
              </div>
            }
            <div class="fact"><dt>Valor en libros</dt><dd>{{ holding.avg_cost === null ? '—' : money(String(Number(holding.avg_cost) * Number(holding.qty)), holding.currency) }}</dd></div>
            <div class="fact"><dt>Valor de mercado</dt><dd class="privacy-sensitive">{{ holding.amount === null ? '—' : money(holding.amount, holding.currency) }}</dd></div>
            <div class="fact">
              <dt>Rentabilidad total</dt>
              @if (gainOf(holding); as gain) {
                <dd [class.up]="gain.value > 0" [class.down]="gain.value < 0">{{ signed(gain.value, holding.currency) }} ({{ pct(gain.percent) }})</dd>
              } @else {
                <dd>—</dd>
              }
            </div>
          </dl>
        </section>

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="history" />Historial</h3>
          <div class="history">
            @if (history(); as list) {
              @for (trade of list; track trade.id) {
                <div><small>{{ day(trade.date) }}</small>{{ trade.name }} · {{ qty(trade.details.qty) }} × {{ money(trade.details.price, trade.currency) }}</div>
              } @empty {
                <p class="hint">No hay operaciones de este valor.</p>
              }
            } @else {
              <p class="skeleton skeleton-row">&nbsp;</p>
            }
          </div>
        </section>

        @if (writable() && (holding.cost_basis_locked || (holding.security_remapped && details().linked) || details().can_delete_holdings)) {
          <section class="txd-card txd-card--danger">
            @if (holding.security_remapped && details().linked) {
              <div class="setting">
                <span><strong>Valor cambiado a mano</strong><small class="hint">El banco envía {{ holding.provider_ticker }}.</small></span>
                <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="resetting.set(true)">Volver al del banco</button>
              </div>
            }
            @if (holding.cost_basis_locked) {
              <div class="setting">
                <span><strong>Coste bloqueado</strong><small class="hint">Lo fijaste a mano y la sincronización no lo cambia.</small></span>
                <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="unlocking.set(true)">Desbloquear</button>
              </div>
            }
            @if (details().can_delete_holdings) {
              <div class="setting">
                <span><strong>Eliminar posición</strong><small class="hint">Borra la posición y todas sus operaciones. No se puede deshacer.</small></span>
                <button type="button" class="button button--outline-danger button--small" (click)="deleting.set(holding)"><relay-icon name="trash-2" />Eliminar</button>
              </div>
            }
          </section>
        }
        <button dialog-actions type="button" class="button button--secondary" (click)="selected.set(null)">Cerrar</button>
      </relay-catalog-dialog>
    }

    @if (overwriting()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Sustituir el coste medio?" action="Sustituir" [busy]="feedback.busy()"
        [body]="'El coste actual (' + money(selected()?.avg_cost, selected()?.currency ?? account().currency) + ') se sustituirá y quedará bloqueado frente a la sincronización.'"
        (confirmed)="saveCost(selected()!)" (cancelled)="overwriting.set(false)" />
    }
    @if (unlocking()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Desbloquear el coste?" action="Desbloquear" [busy]="feedback.busy()"
        body="Relay volverá a calcular el coste medio a partir de las operaciones o de lo que envíe el banco."
        (confirmed)="unlock(selected()!)" (cancelled)="unlocking.set(false)" />
    }
    @if (resetting()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Volver al valor del banco?" action="Restablecer" [busy]="feedback.busy()"
        [body]="'La posición y sus operaciones pasarán de ' + (selected()?.ticker ?? '') + ' a ' + (selected()?.provider_ticker ?? '') + '.'"
        (confirmed)="reset(selected()!)" (cancelled)="resetting.set(false)" />
    }
    @if (deleting(); as holding) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar la posición?" action="Eliminar posición" [busy]="feedback.busy()" [phrase]="holding.ticker"
        [body]="'Se borrarán ' + holding.name + ' y todas sus operaciones en esta cuenta. Los saldos se recalcularán.'"
        (confirmed)="remove(holding)" (cancelled)="deleting.set(null)" />
    }
  `,
})
export class AccountHoldings {
  private readonly api = inject(AccountsApi);
  readonly account = input.required<Account>();
  readonly details = input.required<AccountDetails>();
  /** Brokerage cash in minor units, shown as its own row; null hides it. */
  readonly cashCents = input<number | null>(null);
  readonly changed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly rows = signal<HoldingRow[] | null>(null);
  protected readonly trades = signal<TradeRow[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly selected = signal<HoldingRow | null>(null);
  protected readonly cost = signal<{ total: string; perShare: string } | null>(null);
  protected readonly remapping = signal(false);
  protected readonly overwriting = signal(false);
  protected readonly unlocking = signal(false);
  protected readonly resetting = signal(false);
  protected readonly deleting = signal<HoldingRow | null>(null);
  protected ticker = '';
  protected readonly money = money;
  protected readonly qty = quantity;
  protected readonly pct = percent;
  protected readonly day = shortDate;
  protected readonly Number = Number;
  protected readonly String = String;
  protected readonly gainOf = holdingReturn;
  protected readonly writable = computed(() => this.account().capabilities.write);
  protected readonly cash = computed(() => {
    const cents = this.cashCents();
    return cents === null || this.account().account_type !== 'investment' ? null : centsToInput(cents, this.account().currency);
  });
  protected readonly history = computed(() => {
    const holding = this.selected();
    const trades = this.trades();
    return holding && trades ? trades.filter((trade) => trade.details.security_id === holding.security_id) : null;
  });

  constructor() {
    effect(() => {
      const id = this.account().id;
      untracked(() => {
        this.rows.set(null);
        this.trades.set(null);
        void this.load(id);
      });
    });
  }

  protected sourceLabel(holding: HoldingRow): string {
    return COST_SOURCES[holding.cost_basis_source ?? ''] ?? holding.cost_basis_source_label ?? '';
  }

  protected signed(value: number, currency: string): string {
    return `${value > 0 ? '+' : ''}${money(String(value), currency)}`;
  }

  protected open(holding: HoldingRow): void {
    this.feedback.error.set(null);
    this.cost.set(null);
    this.remapping.set(false);
    this.ticker = '';
    this.selected.set(holding);
    if (this.trades() === null) void this.loadTrades();
  }

  protected startCost(holding: HoldingRow): void {
    const perShare = holding.avg_cost === null ? '' : String(Number(Number(holding.avg_cost).toFixed(4)));
    const total = holding.avg_cost === null ? '' : (Number(holding.avg_cost) * Number(holding.qty)).toFixed(2);
    this.cost.set({ total, perShare });
  }

  protected setTotal(holding: HoldingRow, total: string): void {
    const value = this.parse(total);
    this.cost.set({ total, perShare: value === null ? '' : String(Number((value / Number(holding.qty)).toFixed(4))) });
  }

  protected setPerShare(holding: HoldingRow, perShare: string): void {
    const value = this.parse(perShare);
    this.cost.set({ perShare, total: value === null ? '' : (value * Number(holding.qty)).toFixed(2) });
  }

  protected async saveCost(holding: HoldingRow): Promise<void> {
    const draft = this.cost();
    if (!draft) return;
    await this.change('Coste medio actualizado', () => this.api.setCostBasis(holding.id, parseAmount(draft.total)));
    this.overwriting.set(false);
    this.cost.set(null);
  }

  protected async unlock(holding: HoldingRow): Promise<void> {
    await this.change('Coste desbloqueado', () => this.api.unlockCostBasis(holding.id));
    this.unlocking.set(false);
  }

  protected async remap(holding: HoldingRow): Promise<void> {
    const ok = await this.change('Valor cambiado', () => this.api.remapSecurity(holding.id, this.ticker.trim()));
    if (ok) this.selected.set(null);
  }

  protected async reset(holding: HoldingRow): Promise<void> {
    const ok = await this.change('Valor restablecido', () => this.api.resetSecurity(holding.id));
    this.resetting.set(false);
    if (ok) this.selected.set(null);
  }

  protected async remove(holding: HoldingRow): Promise<void> {
    const ok = await this.change('Posición eliminada', () => this.api.deleteHolding(holding.id));
    this.deleting.set(null);
    if (ok) this.selected.set(null);
  }

  private parse(value: string): number | null {
    try {
      return value.trim() ? Number(parseAmount(value)) : null;
    } catch {
      return null;
    }
  }

  private async change(message: string, action: () => Promise<unknown>): Promise<boolean> {
    const ok = await this.feedback.run(message, async () => {
      await action();
      await this.load(this.account().id);
      const current = this.selected();
      if (current) this.selected.set(this.rows()?.find((row) => row.id === current.id || row.security_id === current.security_id) ?? current);
    });
    if (ok) this.changed.emit();
    return ok;
  }

  private async load(id: string): Promise<void> {
    try {
      const rows = await this.api.holdings(id);
      if (id === this.account().id) this.rows.set(rows.filter((row) => Number(row.qty) !== 0));
      this.error.set(null);
    } catch (err) {
      this.rows.set([]);
      this.error.set(errorMessage(err));
    }
  }

  private async loadTrades(): Promise<void> {
    try {
      this.trades.set(await this.api.trades(this.account().id));
    } catch {
      this.trades.set([]);
    }
  }
}
