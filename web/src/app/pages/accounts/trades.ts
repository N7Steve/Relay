import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api';
import { type Account, Finance } from '../../core/finance';
import { isoDate, minorUnits, shortDate } from '../../core/format';
import { toCents } from '../../core/planning';
import { Icon } from '../../shared/icon';
import { CatalogDialog } from '../settings/catalog-dialog';
import { ConfirmDialog } from '../settings/confirm-dialog';
import { Feedback } from '../settings/shared';
import { Callout } from '../settings/ui';
import { AccountsApi, type AccountDetails, type SecurityRef, type TradeRow } from './api';
import { quantity } from './holdings';
import { centsToInput, parseAmount } from './options';
import { money } from './valuations';

export type TradeType = 'buy' | 'sell' | 'deposit' | 'withdrawal' | 'dividend' | 'interest';

export const TRADE_TYPES: { value: TradeType; label: string }[] = [
  { value: 'buy', label: 'Compra' },
  { value: 'sell', label: 'Venta' },
  { value: 'deposit', label: 'Aportación' },
  { value: 'withdrawal', label: 'Retirada' },
  { value: 'dividend', label: 'Dividendo' },
  { value: 'interest', label: 'Intereses' },
];

const ACTIVITY_LABELS: Record<string, string> = {
  Buy: 'Compra',
  Sell: 'Venta',
  Dividend: 'Dividendo',
  Interest: 'Intereses',
  Fee: 'Comisión',
  Reinvestment: 'Reinversión',
  'Sweep In': 'Entrada de efectivo',
  'Sweep Out': 'Salida de efectivo',
};

export function activityLabel(trade: Pick<TradeRow, 'details'>): string {
  const label = trade.details.investment_activity_label;
  if (label && ACTIVITY_LABELS[label]) return ACTIVITY_LABELS[label];
  return Number(trade.details.qty) < 0 ? 'Venta' : Number(trade.details.qty) > 0 ? 'Compra' : (label ?? 'Operación');
}

/** The combobox id create_form resolves: "TICKER" or "TICKER|MIC". */
export function securityId(security: Pick<SecurityRef, 'ticker' | 'exchange_operating_mic'>): string {
  return security.exchange_operating_mic ? `${security.ticker}|${security.exchange_operating_mic}` : (security.ticker ?? '');
}

export interface TradeDraft {
  row: TradeRow | null;
  type: TradeType;
  ticker: string;
  date: string;
  amount: string;
  qty: string;
  price: string;
  fee: string;
  transferAccountId: string;
  notes: string;
  excluded: boolean;
}

/** create_trade / update_trade arguments for the draft. */
export function tradePayload(draft: TradeDraft, currency: string): Record<string, unknown> {
  const decimal = (value: string) => parseAmount(value);
  if (draft.row) {
    const payload: Record<string, unknown> = { date: draft.date, notes: draft.notes.trim(), excluded: draft.excluded };
    if (Number(draft.row.details.qty) === 0) payload['amount'] = decimal(draft.amount);
    else Object.assign(payload, { type: draft.type, qty: decimal(draft.qty), price: decimal(draft.price), fee: decimal(draft.fee || '0') });
    return payload;
  }
  const payload: Record<string, unknown> = { type: draft.type, date: draft.date, currency };
  if (draft.type === 'buy' || draft.type === 'sell') {
    Object.assign(payload, { ticker: draft.ticker.trim(), qty: decimal(draft.qty), price: decimal(draft.price), fee: decimal(draft.fee || '0') });
  } else {
    payload['amount'] = decimal(draft.amount);
    if (draft.ticker && (draft.type === 'dividend' || draft.type === 'interest')) payload['ticker'] = draft.ticker;
    if (draft.transferAccountId && (draft.type === 'deposit' || draft.type === 'withdrawal')) payload['transfer_account_id'] = draft.transferAccountId;
  }
  return payload;
}

/** Trades of an investment account (classic trades): list, add by type, edit and delete. */
@Component({
  selector: 'relay-account-trades',
  imports: [FormsModule, Icon, CatalogDialog, ConfirmDialog, Callout],
  styles: `
    :host { display: block; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--border-primary); }
    .head h2 { font-size: 15px; font-weight: var(--font-weight-medium); }
    .row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; width: 100%; padding: 12px 16px; border: 0;
      border-bottom: 1px solid var(--border-primary); text-align: left; font: inherit; color: inherit; background: transparent; cursor: pointer; }
    .row:last-child { border-bottom: 0; }
    .row:hover { background-color: var(--color-container-inset); }
    .row:disabled { cursor: default; }
    .main { display: flex; flex-direction: column; min-width: 0; }
    .main strong { overflow: hidden; font-size: 14px; font-weight: var(--font-weight-medium); text-overflow: ellipsis; white-space: nowrap; }
    .main small { font-size: 12.5px; color: var(--text-secondary); }
    .value { font-variant-numeric: tabular-nums; font-weight: var(--font-weight-semibold); }
    .in { color: var(--amount-in); }
    .excluded { opacity: 0.55; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .grid .wide { grid-column: 1 / -1; }
    @media (max-width: 560px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    .hint { font-size: 12.5px; color: var(--text-secondary); }
    .switch-line { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .switch-line strong { display: block; font-size: 14px; font-weight: var(--font-weight-medium); }
    .switch { position: relative; flex-shrink: 0; width: 38px; height: 22px; border: 0; border-radius: 999px; padding: 0;
      background-color: var(--color-gray-300); cursor: pointer; transition: background-color 150ms ease; }
    .switch::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 999px;
      background-color: var(--color-white); box-shadow: var(--shadow-xs); transition: transform 150ms ease; }
    .switch[aria-checked='true'] { background-color: var(--color-success); }
    .switch[aria-checked='true']::after { transform: translateX(16px); }
    .left { margin-right: auto; }
  `,
  template: `
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }
    <section class="card card--flush">
      <header class="head">
        <h2>Operaciones</h2>
        @if (canCreate()) {
          <button type="button" class="button button--secondary button--small" (click)="startNew()"><relay-icon name="plus" />Nueva operación</button>
        }
      </header>
      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }
      @if (rows(); as list) {
        @for (trade of list; track trade.id) {
          <button type="button" class="row" [class.excluded]="trade.excluded" [disabled]="!writable()" (click)="startEdit(trade)">
            <span class="main">
              <strong>{{ trade.security?.name || trade.name }}</strong>
              <small>{{ day(trade.date) }} · {{ label(trade) }}{{ Number(trade.details.qty) ? ' · ' + qty(abs(trade.details.qty)) + ' × ' + money(trade.details.price, trade.currency) : '' }}{{ trade.excluded ? ' · Excluida' : '' }}</small>
            </span>
            <span class="value privacy-sensitive" [class.in]="Number(trade.amount) < 0">{{ signedAmount(trade) }}</span>
          </button>
        } @empty {
          <p class="empty-list muted">Esta cuenta aún no tiene operaciones.</p>
        }
      } @else {
        @for (row of [1, 2, 3]; track row) {
          <p class="skeleton skeleton-row">&nbsp;</p>
        }
      }
    </section>

    @if (draft(); as d) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="d.row ? 'Editar operación' : 'Nueva operación'" icon="arrow-left-right" tone="var(--color-blue-500)" (closed)="draft.set(null)">
        @if (feedback.error(); as message) {
          <relay-callout kind="danger">{{ message }}</relay-callout>
        }
        @if (d.row?.protection) {
          <relay-callout kind="info" icon="lock">
            Protegida frente a la sincronización.
            <button type="button" class="link" [disabled]="feedback.busy()" (click)="unlock(d.row!)">Desbloquear</button>
          </relay-callout>
        }
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="pencil-line" />{{ d.row ? (d.row.security?.ticker ?? label(d.row)) : 'Operación' }}</h3>
          <div class="grid">
            @if (!d.row || !isCash(d.row)) {
              <label class="form-field" [class.wide]="!d.row">
                <span class="form-field__label">Tipo</span>
                <select class="form-field__input" name="type" [disabled]="locked(d)" [(ngModel)]="d.type">
                  @for (option of d.row ? securityTypes : types; track option.value) {
                    <option [value]="option.value">{{ option.label }}</option>
                  }
                </select>
              </label>
            }
            @if (!d.row && (d.type === 'buy' || d.type === 'sell')) {
              <label class="form-field wide">
                <span class="form-field__label">Valor (ticker)</span>
                <input class="form-field__input" name="ticker" required placeholder="Ej. VWCE o AAPL" list="account-securities" [(ngModel)]="d.ticker" />
                <datalist id="account-securities">
                  @for (security of securities(); track security.id) {
                    <option [value]="securityKey(security)">{{ security.name }}</option>
                  }
                </datalist>
              </label>
            }
            @if (!d.row && (d.type === 'dividend' || d.type === 'interest')) {
              <label class="form-field wide">
                <span class="form-field__label">{{ d.type === 'dividend' ? 'Valor' : 'Valor (opcional)' }}</span>
                <select class="form-field__input" name="security" [(ngModel)]="d.ticker">
                  @if (d.type === 'interest') {
                    <option value="">Efectivo de la cuenta</option>
                  }
                  @for (security of securities(); track security.id) {
                    <option [value]="securityKey(security)">{{ security.name || security.ticker }}</option>
                  }
                </select>
              </label>
            }
            <label class="form-field">
              <span class="form-field__label">Fecha</span>
              <input class="form-field__input" type="date" name="date" required [max]="today" [disabled]="locked(d)" [(ngModel)]="d.date" />
            </label>
            @if (usesAmount(d)) {
              <label class="form-field">
                <span class="form-field__label">Importe ({{ account().currency }})</span>
                <input class="form-field__input" name="amount" inputmode="decimal" required placeholder="0,00" [disabled]="locked(d)" [(ngModel)]="d.amount" />
              </label>
            } @else {
              <label class="form-field">
                <span class="form-field__label">Cantidad</span>
                <input class="form-field__input" name="qty" inputmode="decimal" required placeholder="10" [disabled]="locked(d)" [(ngModel)]="d.qty" />
              </label>
              <label class="form-field">
                <span class="form-field__label">Precio por acción</span>
                <input class="form-field__input" name="price" inputmode="decimal" required placeholder="0,00" [disabled]="locked(d)" [(ngModel)]="d.price" />
              </label>
              <label class="form-field">
                <span class="form-field__label">Comisión</span>
                <input class="form-field__input" name="fee" inputmode="decimal" placeholder="0,00" [disabled]="locked(d)" [(ngModel)]="d.fee" />
              </label>
            }
            @if (!d.row && (d.type === 'deposit' || d.type === 'withdrawal')) {
              <label class="form-field wide">
                <span class="form-field__label">{{ d.type === 'deposit' ? 'Desde la cuenta' : 'Hacia la cuenta' }}</span>
                <select class="form-field__input" name="transfer" [(ngModel)]="d.transferAccountId">
                  <option value="">Ninguna (solo esta cuenta)</option>
                  @for (option of transferAccounts(); track option.id) {
                    <option [value]="option.id">{{ option.name }}</option>
                  }
                </select>
              </label>
            }
          </div>
          @if (d.row && locked(d)) {
            <p class="hint">Llegó del banco: solo puedes cambiar las notas y si se excluye.</p>
          }
        </section>
        @if (d.row) {
          <section class="txd-card">
            <h3 class="txd-card-title"><relay-icon name="notebook-pen" />Notas</h3>
            <label class="form-field">
              <span class="form-field__label">Notas</span>
              <textarea class="form-field__input" name="notes" rows="3" [(ngModel)]="d.notes"></textarea>
            </label>
            <div class="switch-line">
              <span><strong>Excluir</strong><small class="hint">No cuenta en saldos ni informes.</small></span>
              <button type="button" class="switch" role="switch" aria-label="Excluir" [attr.aria-checked]="d.excluded" (click)="d.excluded = !d.excluded"></button>
            </div>
          </section>
        }
        @if (d.row) {
          <button dialog-actions type="button" class="button button--outline-danger left" (click)="deleting.set(d.row)"><relay-icon name="trash-2" />Eliminar</button>
        }
        <button dialog-actions type="button" class="button button--secondary" (click)="draft.set(null)">Cancelar</button>
        <button dialog-actions type="button" class="button button--primary" [disabled]="feedback.busy() || !ready(d)" (click)="save(d)">
          <relay-icon name="check" />{{ d.row ? 'Guardar cambios' : 'Añadir operación' }}
        </button>
      </relay-catalog-dialog>
    }

    @if (deleting(); as trade) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar la operación?" action="Eliminar" [busy]="feedback.busy()"
        [body]="'Se borrará ' + trade.name + ' y se recalcularán las posiciones y los saldos. No se puede deshacer.'"
        (confirmed)="remove(trade)" (cancelled)="deleting.set(null)" />
    }
  `,
})
export class AccountTrades {
  private readonly api = inject(AccountsApi);
  private readonly finance = inject(Finance);
  readonly account = input.required<Account>();
  readonly details = input.required<AccountDetails>();
  readonly changed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly rows = signal<TradeRow[] | null>(null);
  protected readonly securities = signal<SecurityRef[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly draft = signal<TradeDraft | null>(null);
  protected readonly deleting = signal<TradeRow | null>(null);
  protected readonly types = TRADE_TYPES;
  protected readonly securityTypes = TRADE_TYPES.slice(0, 2);
  protected readonly today = isoDate(new Date());
  protected readonly money = money;
  protected readonly qty = quantity;
  protected readonly day = shortDate;
  protected readonly label = activityLabel;
  protected readonly securityKey = securityId;
  protected readonly Number = Number;
  protected readonly writable = computed(() => this.account().capabilities.write);
  /** Classic offers new trades on investment accounts that support them, never on crypto. */
  protected readonly canCreate = computed(() => this.writable() && this.details().supports_trades && this.account().account_type === 'investment');
  protected readonly transferAccounts = computed(() =>
    this.finance.accounts()?.filter((account) => account.id !== this.account().id && account.capabilities.write) ?? [],
  );

  constructor() {
    effect(() => {
      const id = this.account().id;
      untracked(() => {
        this.rows.set(null);
        void this.load(id);
      });
    });
  }

  protected abs(value: string): number {
    return Math.abs(Number(value));
  }

  protected isCash(trade: TradeRow): boolean {
    return Number(trade.details.qty) === 0;
  }

  protected usesAmount(d: TradeDraft): boolean {
    return d.row ? this.isCash(d.row) : !(d.type === 'buy' || d.type === 'sell');
  }

  protected locked(d: TradeDraft): boolean {
    return !!d.row?.linked;
  }

  protected signedAmount(trade: TradeRow): string {
    const value = -Number(trade.amount);
    return `${value > 0 ? '+' : ''}${money(String(value), trade.currency)}`;
  }

  protected ready(d: TradeDraft): boolean {
    if (!d.date) return false;
    if (d.row) return this.usesAmount(d) ? !!d.amount.trim() : !!d.qty.trim() && !!d.price.trim();
    if (d.type === 'buy' || d.type === 'sell') return !!d.ticker.trim() && !!d.qty.trim() && !!d.price.trim();
    if (d.type === 'dividend' && !d.ticker) return false;
    return !!d.amount.trim();
  }

  protected startNew(): void {
    this.feedback.error.set(null);
    this.draft.set({ row: null, type: 'buy', ticker: '', date: this.today, amount: '', qty: '', price: '', fee: '', transferAccountId: '', notes: '', excluded: false });
  }

  protected startEdit(trade: TradeRow): void {
    if (!this.writable()) return;
    this.feedback.error.set(null);
    const units = minorUnits(trade.currency);
    this.draft.set({
      row: trade,
      type: Number(trade.details.qty) < 0 ? 'sell' : 'buy',
      ticker: '',
      date: trade.date,
      amount: centsToInput(Math.abs(toCents(trade.amount, units)), trade.currency),
      qty: String(Math.abs(Number(trade.details.qty))),
      price: String(Number(trade.details.price)),
      fee: trade.details.fee ? String(Number(trade.details.fee)) : '',
      transferAccountId: '',
      notes: trade.notes ?? '',
      excluded: trade.excluded,
    });
  }

  protected async save(d: TradeDraft): Promise<void> {
    const ok = await this.feedback.run(d.row ? 'Operación actualizada' : 'Operación añadida', async () => {
      const payload = tradePayload(d, this.account().currency);
      if (d.row) {
        // A bank-linked trade only takes notes and exclusion.
        const changes = this.locked(d) ? { notes: payload['notes'], excluded: payload['excluded'] } : payload;
        await this.api.updateTrade(d.row.entryable_id, changes);
      } else {
        await this.api.createTrade(this.account().id, payload);
      }
    });
    if (ok) this.after();
  }

  protected async unlock(trade: TradeRow): Promise<void> {
    const ok = await this.feedback.run('Operación desbloqueada', async () => {
      const updated = await this.api.unlockTrade(trade.entryable_id);
      const current = this.draft();
      if (current) this.draft.set({ ...current, row: { ...trade, protection: updated.protection ?? null } });
    });
    if (ok) void this.load(this.account().id);
  }

  protected async remove(trade: TradeRow): Promise<void> {
    const ok = await this.feedback.run('Operación eliminada', async () => {
      await this.api.deleteTrade(trade.entryable_id);
    });
    this.deleting.set(null);
    if (ok) this.after();
  }

  private after(): void {
    this.draft.set(null);
    this.changed.emit();
    void this.load(this.account().id);
  }

  private async load(id: string): Promise<void> {
    try {
      const [rows, holdings] = await Promise.all([this.api.trades(id), this.api.holdings(id).catch(() => [])]);
      if (id !== this.account().id) return;
      this.rows.set(rows);
      // Securities for dividends and the ticker suggestions: holdings first, then any traded one.
      const seen = new Map<string, SecurityRef>();
      for (const holding of holdings) {
        if (holding.ticker) seen.set(holding.security_id, { id: holding.security_id, ticker: holding.ticker, name: holding.name, exchange_operating_mic: holding.exchange_operating_mic });
      }
      for (const trade of rows) if (trade.security?.ticker && !trade.security.cash) seen.set(trade.security.id, trade.security);
      this.securities.set([...seen.values()]);
      this.error.set(null);
    } catch (err) {
      this.rows.set([]);
      this.error.set(errorMessage(err));
    }
  }
}
