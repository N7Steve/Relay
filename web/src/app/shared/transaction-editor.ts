import {
  Component,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { formatMoney, isoDate, minorUnits } from '../core/format';
import {
  type EditableField,
  type Transaction,
  type TransactionChanges,
  Transactions,
  categoryOptions,
} from '../core/transactions';
import { Icon } from './icon';

/** Result of closing the editor: what changed, if anything. */
export type EditorResult =
  | { kind: 'saved'; transaction: Transaction }
  | { kind: 'created'; transaction: Transaction }
  | { kind: 'deleted'; id: string }
  | { kind: 'cancelled' };

/** Edits a transaction (only the fields the API allows) or creates a new one. */
@Component({
  selector: 'relay-transaction-editor',
  imports: [FormsModule, Icon],
  template: `
    <dialog #dialog class="dialog" (cancel)="close($event)" (click)="backdrop($event)">
      <form class="dialog-body" (ngSubmit)="save()">
        <header class="dialog-header">
          <h2>{{ creating() ? 'Nueva transacción' : 'Transacción' }}</h2>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="finish({ kind: 'cancelled' })">
            <relay-icon name="close" />
          </button>
        </header>

        @if (transaction(); as current) {
          <p class="dialog-meta">
            {{ current.account.name }}
            @if (current.transfer?.other_account; as other) {
              · Transferencia {{ current.classification === 'income' ? 'desde' : 'a' }} {{ other.name }}
            }
            @if (current.merchant) {
              · {{ current.merchant.name }}
            }
          </p>
        } @else {
          <label class="field">
            <span>Cuenta</span>
            <select name="account" required [ngModel]="accountId()" (ngModelChange)="accountId.set($event)">
              @for (account of writableAccounts(); track account.id) {
                <option [value]="account.id">{{ account.name }} ({{ account.currency }})</option>
              }
            </select>
          </label>
        }

        @if (can('name')) {
          <label class="field">
            <span>Descripción</span>
            <input name="name" required [(ngModel)]="name" />
          </label>
        } @else if (transaction(); as current) {
          <p class="dialog-title">{{ current.name }}</p>
        }

        @if (can('amount')) {
          <div class="field-row">
            <div class="segmented segmented--small" role="radiogroup" aria-label="Tipo">
              <button type="button" role="radio" [attr.aria-checked]="nature() === 'expense'"
                [class.active]="nature() === 'expense'" (click)="nature.set('expense')">Gasto</button>
              <button type="button" role="radio" [attr.aria-checked]="nature() === 'income'"
                [class.active]="nature() === 'income'" (click)="nature.set('income')">Ingreso</button>
            </div>
            <label class="field field--grow">
              <span>Importe ({{ currency() }})</span>
              <input name="amount" inputmode="decimal" required [(ngModel)]="amount" />
            </label>
          </div>
        } @else if (transaction(); as current) {
          <p class="dialog-amount" [class.amount--income]="current.signed_amount_cents > 0">
            {{ money(current.signed_amount_cents, current.currency) }}
          </p>
        }

        @if (can('date')) {
          <label class="field">
            <span>Fecha</span>
            <input name="date" type="date" required [(ngModel)]="date" />
          </label>
        }

        @if (can('category_id')) {
          <label class="field">
            <span>Categoría</span>
            <select name="category" [(ngModel)]="categoryId">
              <option value="">Sin categoría</option>
              @for (option of categories(); track option.category.id) {
                <option [value]="option.category.id">{{ option.depth ? '— ' : '' }}{{ option.category.name }}</option>
              }
            </select>
          </label>
        }

        @if (can('tag_ids') && tx.tags().length) {
          <fieldset class="field">
            <legend>Etiquetas</legend>
            <div class="chips">
              @for (tag of tx.tags(); track tag.id) {
                <button type="button" class="chip" [class.active]="tagIds().has(tag.id)"
                  [style.--chip]="tag.color" (click)="toggleTag(tag.id)">{{ tag.name }}</button>
              }
            </div>
          </fieldset>
        }

        @if (can('notes')) {
          <label class="field">
            <span>Notas</span>
            <textarea name="notes" rows="3" [(ngModel)]="notes"></textarea>
          </label>
        }

        @if (!creating() && !editable().length) {
          <p class="muted">No tienes permiso para editar esta transacción.</p>
        }

        @if (error()) {
          <p class="form-error" role="alert">{{ error() }}</p>
        }

        <footer class="dialog-footer">
          @if (canDelete()) {
            <button type="button" class="button button--danger" [disabled]="busy()" (click)="remove()">
              {{ confirmDelete() ? '¿Seguro? Eliminar' : 'Eliminar' }}
            </button>
          }
          <span class="spacer"></span>
          <button type="button" class="button button--secondary" (click)="finish({ kind: 'cancelled' })">Cancelar</button>
          @if (creating() || editable().length) {
            <button type="submit" class="button button--primary" [disabled]="busy()">
              {{ busy() ? 'Guardando…' : creating() ? 'Crear' : 'Guardar' }}
            </button>
          }
        </footer>
      </form>
    </dialog>
  `,
})
export class TransactionEditor {
  protected readonly tx = inject(Transactions);
  private readonly finance = inject(Finance);
  /** The transaction to edit; null creates a new one. */
  readonly transaction = input<Transaction | null>(null);
  /** Preselected account when creating. */
  readonly defaultAccountId = input<string | undefined>();
  readonly done = output<EditorResult>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly creating = computed(() => this.transaction() === null);
  protected readonly editable = computed<EditableField[]>(() =>
    this.creating() ? ['name', 'amount', 'date', 'category_id', 'tag_ids', 'notes'] : (this.transaction()?.editable_fields ?? []),
  );
  protected readonly canDelete = computed(() => !this.creating() && this.editable().includes('name'));
  protected readonly categories = computed(() => categoryOptions(this.tx.categories()));
  protected readonly writableAccounts = computed(() =>
    (this.finance.accounts() ?? []).filter((account) => account.capabilities.write && account.status !== 'disabled'),
  );

  protected name = '';
  protected amount = '';
  protected date = isoDate(new Date());
  protected notes = '';
  protected categoryId = '';
  protected readonly accountId = signal('');
  protected readonly nature = signal<'income' | 'expense'>('expense');
  protected readonly tagIds = signal(new Set<string>());
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly confirmDelete = signal(false);
  protected readonly money = (cents: number, currency: string) => formatMoney(cents, currency, { sign: true });

  protected readonly currency = computed(() => {
    const current = this.transaction();
    if (current) return current.currency;
    return this.finance.accounts()?.find((account) => account.id === this.accountId())?.currency ?? '';
  });

  constructor() {
    afterNextRender(() => {
      this.reset();
      this.dialog().nativeElement.showModal();
    });
    // Preselect an account once the list is available.
    effect(() => {
      const accounts = this.writableAccounts();
      if (!this.creating() || untracked(this.accountId) || !accounts.length) return;
      const preferred = this.defaultAccountId();
      this.accountId.set(accounts.some((account) => account.id === preferred) ? preferred! : accounts[0].id);
    });
    void this.tx.loadReferences().catch((err: unknown) => this.error.set(errorMessage(err)));
    if (!this.finance.accounts()) void this.finance.refresh();
  }

  protected can(field: EditableField): boolean {
    return this.editable().includes(field);
  }

  protected toggleTag(id: string): void {
    this.tagIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected async save(): Promise<void> {
    await this.run(async () => {
      const current = this.transaction();
      if (!current) {
        const account = this.writableAccounts().find((item) => item.id === this.accountId());
        if (!account) throw new Error('Elige una cuenta');
        const created = await this.tx.create({
          account_id: account.id,
          currency: account.currency,
          name: this.name.trim(),
          date: this.date,
          amount: normalizeAmount(this.amount),
          nature: this.nature(),
          notes: this.notes.trim() || null,
          category_id: this.categoryId || null,
          tag_ids: [...this.tagIds()],
        });
        this.finish({ kind: 'created', transaction: created });
        return;
      }
      const changes = this.changes(current);
      if (!Object.keys(changes).length) {
        this.finish({ kind: 'cancelled' });
        return;
      }
      this.finish({ kind: 'saved', transaction: await this.tx.update(current.id, changes) });
    });
  }

  protected async remove(): Promise<void> {
    const current = this.transaction();
    if (!current) return;
    if (!this.confirmDelete()) {
      this.confirmDelete.set(true);
      return;
    }
    await this.run(async () => {
      await this.tx.remove(current.id);
      this.finish({ kind: 'deleted', id: current.id });
    });
  }

  protected finish(result: EditorResult): void {
    this.dialog().nativeElement.close();
    this.done.emit(result);
  }

  protected close(event: Event): void {
    event.preventDefault();
    if (!this.busy()) this.finish({ kind: 'cancelled' });
  }

  protected backdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement && !this.busy()) this.finish({ kind: 'cancelled' });
  }

  private reset(): void {
    const current = this.transaction();
    if (!current) return;
    this.name = current.name;
    this.amount = toDecimal(current.amount_cents, current.currency);
    this.nature.set(current.classification === 'income' ? 'income' : 'expense');
    this.date = current.date;
    this.notes = current.notes ?? '';
    this.categoryId = current.category?.id ?? '';
    this.tagIds.set(new Set(current.tags.map((tag) => tag.id)));
  }

  /** Only the fields the user changed and is allowed to change. */
  private changes(current: Transaction): TransactionChanges {
    const changes: TransactionChanges = {};
    if (this.can('name') && this.name.trim() !== current.name) changes.name = this.name.trim();
    if (this.can('date') && this.date !== current.date) changes.date = this.date;
    if (this.can('amount')) {
      const amount = normalizeAmount(this.amount);
      const original = current.classification === 'income' ? 'income' : 'expense';
      if (amount !== toDecimal(current.amount_cents, current.currency) || this.nature() !== original) {
        changes.amount = amount;
        changes.nature = this.nature();
      }
    }
    if (this.can('notes') && this.notes.trim() !== (current.notes ?? '')) changes.notes = this.notes.trim();
    if (this.can('category_id') && this.categoryId !== (current.category?.id ?? '')) {
      changes.category_id = this.categoryId || null;
    }
    if (this.can('tag_ids')) {
      const before = current.tags.map((tag) => tag.id).sort().join();
      const after = [...this.tagIds()].sort();
      if (after.join() !== before) changes.tag_ids = after;
    }
    return changes;
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}

/** Minor units as a plain decimal string ("1234.5" style, no grouping). */
export function toDecimal(cents: number, currency: string): string {
  const units = minorUnits(currency);
  const digits = Math.round(Math.log10(units));
  return (Math.abs(cents) / units).toFixed(digits);
}

/** Accepts "1.234,56", "1234,56" or "1234.56" and returns "1234.56". */
export function normalizeAmount(value: string): string {
  let text = value.trim().replace(/\s|€|\$/g, '').replace(/^[-+]/, '');
  if (text.includes(',') && text.includes('.')) {
    text = text.lastIndexOf(',') > text.lastIndexOf('.') ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  } else if (text.includes(',')) {
    text = text.replace(',', '.');
  }
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error('Importe no válido');
  return text;
}
