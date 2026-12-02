import { Component, type ElementRef, type OnInit, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AgendaApi, FREQUENCIES, type Frequency, type ScheduleInput } from '../core/agenda';
import { Api, errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { formatMoney, minorUnits, normalizeAmount, shortDate } from '../core/format';
import { FREQUENCY_LABELS } from '../core/planning';
import { type LedgerEntry, type SplitPart, type Transaction, Transactions, categoryOptions } from '../core/transactions';
import { AGENDA_DIALOG_STYLES } from '../pages/agenda/dialogs';
import { Icon } from './icon';
import { type SplitDraft, initialDrafts, splitParts, splitRemainder } from './transaction-split';
import { Session } from '../core/session';

const DIALOG_STYLES =
  AGENDA_DIALOG_STYLES +
  `
  .dlg-lead { font-size: 13px; color: var(--text-secondary); }
  .dlg-summary { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border-radius: 10px; background-color: var(--color-surface-inset); font-size: 13px; }
  .dlg-summary strong { font-size: 14px; font-weight: var(--font-weight-medium); }
  .dlg-summary small { color: var(--text-secondary); }
`;

/** A movement's amount as typed in Spanish forms ("12,50"). */
function typedAmount(cents: number, currency: string): string {
  const units = minorUnits(currency);
  return (Math.abs(cents) / units).toFixed(Math.round(Math.log10(units))).replace('.', ',');
}

/** Ledger amount (positive leaves the account) of a list transaction, as a decimal string. */
function ledgerAmount(transaction: Pick<Transaction, 'signed_amount_cents' | 'currency'>, sign = 1): string {
  const units = minorUnits(transaction.currency);
  return ((-sign * transaction.signed_amount_cents) / units).toFixed(Math.round(Math.log10(units)));
}

/**
 * A scheduled payment prefilled from a movement (classic
 * scheduled_payments/new?from_entry_id): same account, category, merchant
 * and tags; the movement becomes its first occurrence.
 */
@Component({
  selector: 'relay-transaction-schedule-dialog',
  imports: [FormsModule, Icon],
  styles: DIALOG_STYLES + `.toggles { display: flex; flex-direction: column; gap: 10px; }`,
  template: `
    <dialog #dialog (close)="closed.emit()">
      <form class="dlg-panel" (ngSubmit)="save()">
        <header class="dlg-head">
          <h3>Crear pago recurrente</h3>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="dialog.close()"><relay-icon name="x" /></button>
        </header>
        <div class="dlg-summary">
          <strong>{{ transaction().classification === 'income' ? 'Ingreso' : 'Gasto' }} en {{ transaction().account.name }}</strong>
          <small>{{ classification() }}</small>
          <small>Este movimiento quedará como su primera ocurrencia.</small>
        </div>
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }
        <label class="form-field">
          <span class="form-field__label">Título</span>
          <input class="form-field__input" name="title" required [(ngModel)]="title" />
        </label>
        <div class="form-grid">
          <label class="form-field">
            <span class="form-field__label">Importe</span>
            <span class="form-field__money">
              <input class="form-field__input" name="amount" inputmode="decimal" required [(ngModel)]="amount" />
              <span class="muted">{{ transaction().currency }}</span>
            </span>
          </label>
          <label class="form-field">
            <span class="form-field__label">Frecuencia</span>
            <select class="form-field__input" name="frequency" [(ngModel)]="frequency">
              @for (value of frequencies; track value) {
                <option [value]="value">{{ frequencyLabel(value) }}</option>
              }
            </select>
          </label>
        </div>
        <div class="form-grid">
          <label class="form-field">
            <span class="form-field__label">{{ frequency === 'once' ? 'Fecha' : 'Primera fecha' }}</span>
            <input class="form-field__input" type="date" name="start" required [(ngModel)]="startDate" />
          </label>
          @if (frequency !== 'once') {
            <label class="form-field">
              <span class="form-field__label">Fecha final (opcional)</span>
              <input class="form-field__input" type="date" name="end" [min]="startDate" [(ngModel)]="endDate" />
            </label>
          }
        </div>
        <div class="toggles">
          <label class="toggle">
            <input type="checkbox" name="estimated" [(ngModel)]="estimated" />
            <span><strong>Importe estimado</strong><small class="muted">El importe real puede variar (luz, agua…). Se sustituye por el real al confirmar.</small></span>
          </label>
          @if (!estimated) {
            <label class="toggle">
              <input type="checkbox" name="auto" [(ngModel)]="autoConfirm" />
              <span><strong>Confirmar automáticamente</strong><small class="muted">Crea la transacción en su fecha sin pedir confirmación.</small></span>
            </label>
          }
          @if (transaction().classification !== 'income' && sharedExpenses()) {
            <label class="toggle">
              <input type="checkbox" name="shared" [(ngModel)]="shared" />
              <span><strong>Gasto compartido</strong><small class="muted">Se reparte con el resto del hogar.</small></span>
            </label>
          }
        </div>
        <footer class="dlg-actions">
          <button type="button" class="button button--secondary" (click)="dialog.close()">Cancelar</button>
          <button type="submit" class="button button--primary" [disabled]="saving()">
            @if (saving()) {
              <relay-icon name="loader-circle" class="spin" />
            }
            Crear programación
          </button>
        </footer>
      </form>
    </dialog>
  `,
})
export class TransactionScheduleDialog implements OnInit {
  private readonly agenda = inject(AgendaApi);
  protected readonly sharedExpenses = inject(Session).sharedExpenses;
  private readonly tx = inject(Transactions);
  readonly transaction = input.required<Transaction>();
  readonly done = output<string>();
  readonly closed = output<void>();

  protected readonly frequencies = FREQUENCIES;
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected title = '';
  protected amount = '';
  protected frequency: Frequency = 'monthly';
  protected startDate = '';
  protected endDate = '';
  protected estimated = false;
  protected autoConfirm = false;
  protected shared = false;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly classification = computed(() => {
    const transaction = this.transaction();
    const tags = this.personalTags().map((tag) => tag.name);
    return [transaction.category?.name ?? 'Sin categoría', transaction.merchant?.name, tags.length ? tags.join(', ') : null]
      .filter(Boolean)
      .join(' · ');
  });

  /** Only the viewer's own tags carry over, as in classic. */
  private readonly personalTags = computed(() => {
    const own = new Set(this.tx.tags().map((tag) => tag.id));
    return this.transaction().tags.filter((tag) => own.has(tag.id));
  });

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  ngOnInit(): void {
    const transaction = this.transaction();
    this.title = transaction.name;
    this.amount = typedAmount(transaction.amount_cents, transaction.currency);
    this.startDate = transaction.date;
    this.shared = transaction.classification !== 'income' && transaction.shared_expense;
  }

  protected frequencyLabel(value: string): string {
    return FREQUENCY_LABELS[value] ?? value;
  }

  protected async save(): Promise<void> {
    const transaction = this.transaction();
    const income = transaction.classification === 'income';
    let schedule: ScheduleInput & { from_transaction_id: string };
    try {
      if (!this.title.trim()) throw new Error('Escribe un título');
      if (!this.startDate) throw new Error('Elige la fecha');
      schedule = {
        title: this.title.trim(),
        amount: normalizeAmount(this.amount),
        currency: transaction.currency,
        frequency: this.frequency,
        start_date: this.startDate,
        end_date: this.frequency === 'once' ? null : this.endDate || null,
        account_id: transaction.account.id,
        target_account_id: null,
        category_id: transaction.category?.id ?? null,
        merchant_id: transaction.merchant?.id ?? null,
        payment_type: income ? 'income' : 'expense',
        auto_confirm: this.estimated ? false : this.autoConfirm,
        amount_estimated: this.estimated,
        shared_expense: !income && this.shared,
        tag_ids: this.personalTags().map((tag) => tag.id),
        from_transaction_id: transaction.id,
      };
    } catch (err) {
      this.error.set(errorMessage(err));
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.agenda.create(schedule);
      this.tx.revision.update((value) => value + 1);
      this.done.emit('Pago recurrente creado en la Agenda');
      this.dialog().nativeElement.close();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}

/** Splits a movement in parts with their own description, amount and category (classic transactions/split). */
@Component({
  selector: 'relay-transaction-split-dialog',
  imports: [FormsModule, Icon],
  styles:
    DIALOG_STYLES +
    `
    dialog { width: min(680px, calc(100% - 32px)); }
    .parts { display: flex; flex-direction: column; gap: 8px; }
    .part { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) minmax(0, 3fr) auto; gap: 8px; align-items: end; }
    .part .icon-button { margin-bottom: 4px; }
    .left { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
    .left strong { font-weight: var(--font-weight-medium); }
    .left--off strong { color: var(--color-destructive); }
    .left--ok strong { color: var(--color-success); }
    @media (max-width: 640px) {
      .part { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; }
      .part .part-name { grid-column: 1 / -1; }
    }
  `,
  template: `
    <dialog #dialog (close)="closed.emit()">
      <form class="dlg-panel" (ngSubmit)="save()">
        <header class="dlg-head">
          <h3>Dividir transacción</h3>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="dialog.close()"><relay-icon name="x" /></button>
        </header>
        <div class="dlg-summary">
          <strong>{{ transaction().name }}</strong>
          <small class="privacy-sensitive">{{ total() }} · {{ date() }} · {{ transaction().account.name }}</small>
        </div>
        <p class="dlg-lead">Cada parte se convierte en un movimiento con su propia categoría. El original queda oculto y puedes deshacer la división cuando quieras.</p>
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }
        <div class="parts">
          @for (part of parts(); track $index; let i = $index) {
            <div class="part">
              <label class="form-field part-name">
                <span class="form-field__label">Descripción</span>
                <input class="form-field__input" [name]="'name' + i" [ngModel]="part.name" (ngModelChange)="patch(i, { name: $event })" />
              </label>
              <label class="form-field">
                <span class="form-field__label">Importe</span>
                <span class="form-field__money">
                  <input class="form-field__input" [name]="'amount' + i" inputmode="decimal" placeholder="0,00" [ngModel]="part.amount"
                    (ngModelChange)="patch(i, { amount: $event })" />
                  <span class="muted">{{ transaction().currency }}</span>
                </span>
              </label>
              <label class="form-field">
                <span class="form-field__label">Categoría</span>
                <select class="form-field__input" [name]="'category' + i" [ngModel]="part.categoryId" (ngModelChange)="patch(i, { categoryId: $event })">
                  <option [ngValue]="null">(sin categoría)</option>
                  @for (option of categories(); track option.category.id) {
                    <option [ngValue]="option.category.id">{{ option.depth ? '— ' : '' }}{{ option.category.name }}</option>
                  }
                </select>
              </label>
              <button type="button" class="icon-button" [attr.aria-label]="'Quitar la parte ' + (i + 1)" [disabled]="parts().length <= 2"
                (click)="removePart(i)"><relay-icon name="trash-2" /></button>
            </div>
          }
        </div>
        <div class="left" [class.left--ok]="remainder() === 0" [class.left--off]="remainder() < 0">
          <button type="button" class="button button--secondary button--small" [disabled]="parts().length >= 100" (click)="addPart()">
            <relay-icon name="plus" />Añadir parte
          </button>
          <span>
            {{ remainder() < 0 ? 'Te pasas en' : 'Queda por asignar' }}
            <strong class="privacy-sensitive">{{ money(remainder()) }}</strong>
          </span>
        </div>
        <footer class="dlg-actions">
          <button type="button" class="button button--secondary" (click)="dialog.close()">Cancelar</button>
          <button type="submit" class="button button--primary" [disabled]="saving() || remainder() !== 0">
            @if (saving()) {
              <relay-icon name="loader-circle" class="spin" />
            }
            Dividir
          </button>
        </footer>
      </form>
    </dialog>
  `,
})
export class TransactionSplitDialog implements OnInit {
  private readonly tx = inject(Transactions);
  readonly transaction = input.required<Transaction>();
  readonly done = output<string>();
  readonly closed = output<void>();

  protected readonly parts = signal<SplitDraft[]>([]);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly categories = computed(() => categoryOptions(this.tx.categories()));
  protected readonly remainder = computed(() => splitRemainder(this.transaction(), this.parts()));
  protected readonly total = computed(() => formatMoney(this.transaction().signed_amount_cents, this.transaction().currency, { sign: true }));
  protected readonly date = computed(() => shortDate(this.transaction().date));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  ngOnInit(): void {
    this.parts.set(initialDrafts(this.transaction()));
  }

  protected money(cents: number): string {
    return formatMoney(Math.abs(cents), this.transaction().currency);
  }

  protected patch(index: number, changes: Partial<SplitDraft>): void {
    this.parts.update((parts) => parts.map((part, i) => (i === index ? { ...part, ...changes } : part)));
  }

  /** A new part starts with whatever is left. */
  protected addPart(): void {
    const left = this.remainder();
    this.parts.update((parts) => [
      ...parts,
      { name: '', amount: left > 0 ? typedAmount(left, this.transaction().currency) : '', categoryId: null },
    ]);
  }

  protected removePart(index: number): void {
    this.parts.update((parts) => parts.filter((_, i) => i !== index));
  }

  protected async save(): Promise<void> {
    const transaction = this.transaction();
    let parts: SplitPart[];
    try {
      parts = splitParts(transaction, this.parts());
    } catch (err) {
      this.error.set(errorMessage(err));
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.tx.split(transaction.id, parts);
      this.done.emit(`Dividida en ${parts.length} partes`);
      this.dialog().nativeElement.close();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}

/**
 * Pairs a movement with its other leg as a transfer (classic transfer_matches/new):
 * an existing movement of the same amount in another account, or a new one
 * created there.
 */
@Component({
  selector: 'relay-transaction-match-dialog',
  imports: [FormsModule, Icon],
  styles:
    DIALOG_STYLES +
    `
    .options { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; border: 0; }
    .option { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--border-secondary); border-radius: 10px; cursor: pointer; }
    .option:has(input:checked) { border-color: var(--border-primary); background-color: var(--color-container-hover); }
    .option input { flex-shrink: 0; width: 16px; height: 16px; margin: 0; }
    .option-text { display: flex; flex: 1; flex-direction: column; min-width: 0; font-size: 13px; }
    .option-text strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--font-weight-medium); }
    .option-text small { color: var(--text-secondary); }
    .option-amount { font-size: 13px; font-weight: var(--font-weight-medium); white-space: nowrap; }
  `,
  template: `
    <dialog #dialog (close)="closed.emit()">
      <form class="dlg-panel" (ngSubmit)="save()">
        <header class="dlg-head">
          <h3>Vincular como transferencia</h3>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="dialog.close()"><relay-icon name="x" /></button>
        </header>
        <div class="dlg-summary">
          <strong>{{ outflow() ? 'Sale de' : 'Entra en' }} {{ transaction().account.name }}</strong>
          <small class="privacy-sensitive">{{ transaction().name }} · {{ amountLabel() }} · {{ date(transaction().date) }}</small>
        </div>
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }
        @if (loading()) {
          <p class="skeleton skeleton-row"></p>
          <p class="skeleton skeleton-row"></p>
        } @else {
          <fieldset class="options">
            <legend class="form-field__label">{{ outflow() ? '¿A dónde fue?' : '¿De dónde vino?' }}</legend>
            @for (candidate of candidates(); track candidate.transaction_id) {
              <label class="option">
                <input type="radio" name="match" [value]="candidate.transaction_id" [ngModel]="choice()" (ngModelChange)="choice.set($event)" />
                <span class="option-text">
                  <strong>{{ candidate.name }}</strong>
                  <small>{{ candidate.account_name }} · {{ date(candidate.date) }}</small>
                </span>
                <span class="option-amount privacy-sensitive">{{ entryAmount(candidate) }}</span>
              </label>
            } @empty {
              <p class="dlg-lead">No hay movimientos con el mismo importe en tus otras cuentas en los 30 días cercanos.</p>
            }
            @if (targets().length) {
              <label class="option">
                <input type="radio" name="match" value="new" [ngModel]="choice()" (ngModelChange)="choice.set($event)" />
                <span class="option-text">
                  <strong>Crear el otro movimiento</strong>
                  <small>Se añade a la cuenta que elijas con el mismo importe y fecha.</small>
                </span>
              </label>
            }
          </fieldset>
          @if (candidates().length > 1) {
            <p class="alert alert--info small"><relay-icon name="info" />Hay varios candidatos: revisa la fecha y la cuenta antes de vincular.</p>
          }
          @if (choice() === 'new') {
            <label class="form-field">
              <span class="form-field__label">{{ outflow() ? 'Cuenta de destino' : 'Cuenta de origen' }}</span>
              <select class="form-field__input" name="target" [ngModel]="targetId()" (ngModelChange)="targetId.set($event)">
                @for (account of targets(); track account.id) {
                  <option [value]="account.id">{{ account.name }}</option>
                }
              </select>
            </label>
          }
        }
        <footer class="dlg-actions">
          <button type="button" class="button button--secondary" (click)="dialog.close()">Cancelar</button>
          <button type="submit" class="button button--primary" [disabled]="saving() || loading() || !choice() || (choice() === 'new' && !targetId())">
            @if (saving()) {
              <relay-icon name="loader-circle" class="spin" />
            }
            Vincular
          </button>
        </footer>
      </form>
    </dialog>
  `,
})
export class TransactionMatchDialog {
  private readonly tx = inject(Transactions);
  private readonly api = inject(Api);
  private readonly finance = inject(Finance);
  readonly transaction = input.required<Transaction>();
  readonly done = output<string>();
  readonly closed = output<void>();

  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly candidates = signal<LedgerEntry[]>([]);
  /** A candidate's transaction id, or `new`. */
  protected readonly choice = signal<string>('');
  protected readonly targetId = signal('');
  protected readonly outflow = computed(() => this.transaction().signed_amount_cents < 0);
  protected readonly targets = computed(() =>
    this.finance
      .allAccounts()
      .filter((account) => account.id !== this.transaction().account.id && account.capabilities.write && account.status !== 'disabled'),
  );
  protected readonly amountLabel = computed(() => formatMoney(this.transaction().signed_amount_cents, this.transaction().currency, { sign: true }));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      void this.load();
    });
  }

  protected date(value: string): string {
    return shortDate(value);
  }

  /** Signed as it reads in its own account (ledger positive = money out). */
  protected entryAmount(entry: LedgerEntry): string {
    const cents = Math.round(Number(entry.amount) * minorUnits(entry.currency));
    return formatMoney(-cents, entry.currency, { sign: true });
  }

  private async load(): Promise<void> {
    try {
      const result = await this.tx.transferMatchCandidates(this.transaction().id);
      this.candidates.set(result.candidates);
      this.choice.set(result.candidates[0]?.transaction_id ?? (this.targets().length ? 'new' : ''));
      this.targetId.set(this.targets()[0]?.id ?? '');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected async save(): Promise<void> {
    const transaction = this.transaction();
    const choice = this.choice();
    if (!choice) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const other = choice === 'new' ? await this.createCounterpart() : choice;
      try {
        if (this.outflow()) await this.tx.matchTransfer(transaction.id, other);
        else await this.tx.matchTransfer(other, transaction.id);
      } catch (err) {
        // The movement created for this match goes away with it.
        if (choice === 'new') await this.api.write('delete_transaction', { transaction_id: other }).catch(() => undefined);
        throw err;
      }
      this.done.emit('Vinculada como transferencia');
      this.dialog().nativeElement.close();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  /** The missing leg in the chosen account: same date, opposite ledger amount (classic method "new"). */
  private async createCounterpart(): Promise<string> {
    const transaction = this.transaction();
    const target = this.targets().find((account) => account.id === this.targetId());
    if (!target) throw new Error('Elige la otra cuenta');
    const destination = this.outflow() ? target.name : transaction.account.name;
    const created = await this.api.write<LedgerEntry>('create_transaction', {
      account_id: target.id,
      name: `Transferencia a ${destination}`,
      date: transaction.date,
      amount: ledgerAmount(transaction, -1),
      currency: transaction.currency,
    });
    return created.transaction_id;
  }
}

interface SecurityOption {
  id: string;
  name: string | null;
  ticker: string | null;
  exchange_operating_mic: string | null;
}

/** Round to a fixed number of decimals without trailing zeros. */
function rounded(value: number, digits: number): string {
  return String(Number(value.toFixed(digits))).replace('.', ',');
}

/**
 * Turns a cash movement of an investment account into a buy or sell of a
 * security (classic convert_to_trade). Typing the quantity works out the
 * price from the amount, and the other way round.
 */
@Component({
  selector: 'relay-transaction-trade-dialog',
  imports: [FormsModule, Icon],
  styles: DIALOG_STYLES,
  template: `
    <dialog #dialog (close)="closed.emit()">
      <form class="dlg-panel" (ngSubmit)="save()">
        <header class="dlg-head">
          <h3>Convertir en {{ sell() ? 'venta' : 'compra' }} de valores</h3>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="dialog.close()"><relay-icon name="x" /></button>
        </header>
        <div class="dlg-summary">
          <strong>{{ transaction().name }}</strong>
          <small class="privacy-sensitive">{{ amountLabel() }} · {{ transaction().account.name }}</small>
          <small>El movimiento original se excluye y se crea la operación con su fecha e importe.</small>
        </div>
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }
        <label class="form-field">
          <span class="form-field__label">Valor</span>
          <select class="form-field__input" name="security" required [ngModel]="securityId()" (ngModelChange)="securityId.set($event)"
            [disabled]="loading()">
            <option value="" disabled>{{ loading() ? 'Cargando…' : securities().length ? 'Elige un valor' : 'No hay valores en tus carteras' }}</option>
            @for (security of securities(); track security.id) {
              <option [value]="security.id">{{ label(security) }}</option>
            }
          </select>
        </label>
        <div class="form-grid">
          <label class="form-field">
            <span class="form-field__label">Cantidad</span>
            <input class="form-field__input" name="quantity" inputmode="decimal" placeholder="0" [ngModel]="quantity()"
              (ngModelChange)="setQuantity($event)" />
          </label>
          <label class="form-field">
            <span class="form-field__label">Precio por unidad</span>
            <span class="form-field__money">
              <input class="form-field__input" name="price" inputmode="decimal" placeholder="0,00" [ngModel]="price()" (ngModelChange)="setPrice($event)" />
              <span class="muted">{{ transaction().currency }}</span>
            </span>
          </label>
        </div>
        <p class="dlg-lead">Solo aparecen los valores que ya tienes o has operado en tus cuentas. Para uno nuevo, registra la operación desde la cuenta de inversión.</p>
        <footer class="dlg-actions">
          <button type="button" class="button button--secondary" (click)="dialog.close()">Cancelar</button>
          <button type="submit" class="button button--primary" [disabled]="saving() || !securityId()">
            @if (saving()) {
              <relay-icon name="loader-circle" class="spin" />
            }
            Convertir
          </button>
        </footer>
      </form>
    </dialog>
  `,
})
export class TransactionTradeDialog {
  private readonly api = inject(Api);
  private readonly tx = inject(Transactions);
  readonly transaction = input.required<Transaction>();
  readonly done = output<string>();
  readonly closed = output<void>();

  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly securities = signal<SecurityOption[]>([]);
  protected readonly securityId = signal('');
  protected readonly quantity = signal('');
  protected readonly price = signal('');
  /** Money coming in is a sale, as in classic. */
  protected readonly sell = computed(() => this.transaction().signed_amount_cents > 0);
  protected readonly amountLabel = computed(() => formatMoney(this.transaction().signed_amount_cents, this.transaction().currency, { sign: true }));
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      void this.load();
    });
  }

  protected label(security: SecurityOption): string {
    const ticker = security.ticker ?? '';
    return security.name && security.name !== ticker ? `${ticker} · ${security.name}` : ticker || (security.name ?? '');
  }

  private get amount(): number {
    const transaction = this.transaction();
    return transaction.amount_cents / minorUnits(transaction.currency);
  }

  protected setQuantity(value: string): void {
    this.quantity.set(value);
    const qty = this.parse(value);
    if (qty) this.price.set(rounded(this.amount / qty, 4));
  }

  protected setPrice(value: string): void {
    this.price.set(value);
    const price = this.parse(value);
    if (price) this.quantity.set(rounded(this.amount / price, 6));
  }

  private parse(value: string): number | null {
    try {
      const number = Number(normalizeAmount(value));
      return number > 0 ? number : null;
    } catch {
      return null;
    }
  }

  private async load(): Promise<void> {
    try {
      const all: SecurityOption[] = [];
      for (let page = 1; page <= 10; page++) {
        const result = await this.api.action<{ data: SecurityOption[]; pagination: { next_page: number | null } }>('list_local_securities', {
          page,
          per_page: 100,
        });
        all.push(...result.data);
        if (!result.pagination.next_page) break;
      }
      this.securities.set(all.filter((security) => security.ticker).sort((a, b) => (a.ticker ?? '').localeCompare(b.ticker ?? '', 'es')));
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected async save(): Promise<void> {
    const transaction = this.transaction();
    let quantity: string;
    let price: string;
    try {
      if (!this.securityId()) throw new Error('Elige un valor');
      quantity = normalizeAmount(this.quantity());
      price = normalizeAmount(this.price());
      if (!(Number(quantity) > 0) || !(Number(price) > 0)) throw new Error('La cantidad y el precio deben ser mayores que cero');
    } catch (err) {
      this.error.set(err instanceof Error && err.message === 'Importe no válido' ? 'Escribe la cantidad o el precio' : errorMessage(err));
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.tx.convertToTrade(transaction.id, this.securityId(), quantity, price);
      this.done.emit(`Convertida en ${this.sell() ? 'venta' : 'compra'} de valores`);
      this.dialog().nativeElement.close();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
