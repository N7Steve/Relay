import { Component, type ElementRef, type OnInit, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AgendaApi, FREQUENCIES, type Frequency, PAYMENT_TYPE_LABELS, type Schedule, type ScheduleInput } from '../../core/agenda';
import { errorMessage } from '../../core/api';
import { Finance } from '../../core/finance';
import { isoDate, normalizeAmount } from '../../core/format';
import { FREQUENCY_LABELS, type PaymentType } from '../../core/planning';
import { Transactions, categoryOptions } from '../../core/transactions';
import { Icon } from '../../shared/icon';
import { AGENDA_DIALOG_STYLES } from './dialogs';
import { TabIndicator } from '../../shared/tab-indicator';

const TYPE_ICONS: Record<PaymentType, string> = {
  expense: 'arrow-up-right',
  income: 'arrow-down-left',
  transfer: 'arrow-right-left',
};

/**
 * Creates or edits a scheduled payment (classic scheduled_payments/_form).
 * Loan-owned series never reach it: their contract is edited from the loan.
 */
@Component({
  selector: 'relay-agenda-schedule-form',
  imports: [FormsModule, Icon, TabIndicator],
  template: `
    <dialog #dialog (close)="closed.emit()">
      <form class="dlg-panel" (ngSubmit)="save()">
        <header class="dlg-head">
          <h3>{{ schedule() ? 'Editar programación' : 'Nuevo pago programado' }}</h3>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="dialog.close()"><relay-icon name="x" /></button>
        </header>
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }
        <div class="segmented segmented--small types" role="radiogroup" aria-label="Tipo" relayTabIndicator>
          @for (type of paymentTypes; track type) {
            <button type="button" role="radio" [class.active]="form.payment_type === type" [attr.aria-checked]="form.payment_type === type"
              (click)="form.payment_type = type"><relay-icon [name]="typeIcon(type)" />{{ typeLabel(type) }}</button>
          }
        </div>
        <label class="form-field">
          <span class="form-field__label">Título</span>
          <input class="form-field__input" name="title" required [(ngModel)]="form.title" placeholder="Por ejemplo, Alquiler" />
        </label>
        <div class="form-grid">
          <label class="form-field">
            <span class="form-field__label">Importe</span>
            <span class="form-field__money">
              <input class="form-field__input" name="amount" inputmode="decimal" required [(ngModel)]="form.amount" />
              <span class="muted">{{ currency() }}</span>
            </span>
          </label>
          <label class="form-field">
            <span class="form-field__label">Frecuencia</span>
            <select class="form-field__input" name="frequency" [(ngModel)]="form.frequency">
              @for (value of frequencies; track value) {
                <option [value]="value">{{ frequency(value) }}</option>
              }
            </select>
          </label>
        </div>
        <div class="form-grid">
          <label class="form-field">
            <span class="form-field__label">{{ form.payment_type === 'transfer' ? 'Desde' : 'Cuenta' }}</span>
            <select class="form-field__input" name="account" [(ngModel)]="form.account_id">
              @for (account of accounts(); track account.id) {
                <option [value]="account.id">{{ account.name }}</option>
              }
            </select>
          </label>
          @if (form.payment_type === 'transfer') {
            <label class="form-field">
              <span class="form-field__label">Hacia</span>
              <select class="form-field__input" name="target" [(ngModel)]="form.target_account_id">
                <option [ngValue]="null">(elige una cuenta)</option>
                @for (account of accounts(); track account.id) {
                  <option [ngValue]="account.id">{{ account.name }}</option>
                }
              </select>
            </label>
          } @else {
            <label class="form-field">
              <span class="form-field__label">Categoría</span>
              <select class="form-field__input" name="category" [(ngModel)]="form.category_id">
                <option [ngValue]="null">(sin categoría)</option>
                @for (option of categories(); track option.category.id) {
                  <option [ngValue]="option.category.id">{{ option.depth ? '— ' : '' }}{{ option.category.name }}</option>
                }
              </select>
            </label>
          }
        </div>
        <div class="form-grid">
          <label class="form-field">
            <span class="form-field__label">{{ form.frequency === 'once' ? 'Fecha' : 'Primera fecha' }}</span>
            <input class="form-field__input" type="date" name="start" required [(ngModel)]="form.start_date" />
          </label>
          @if (form.frequency !== 'once') {
            <label class="form-field">
              <span class="form-field__label">Fecha final (opcional)</span>
              <input class="form-field__input" type="date" name="end" [min]="form.start_date" [(ngModel)]="form.end_date" />
            </label>
          }
        </div>
        @if (form.payment_type !== 'transfer') {
          <label class="form-field">
            <span class="form-field__label">Comercio</span>
            <select class="form-field__input" name="merchant" [(ngModel)]="form.merchant_id">
              <option [ngValue]="null">(ninguno)</option>
              @for (merchant of tx.merchants(); track merchant.id) {
                <option [ngValue]="merchant.id">{{ merchant.name }}</option>
              }
            </select>
          </label>
        }
        @if (tx.tags().length) {
          <fieldset class="tags">
            <legend class="form-field__label">Etiquetas</legend>
            @for (tag of tx.tags(); track tag.id) {
              <button type="button" class="tag" [class.active]="form.tag_ids.includes(tag.id)" [attr.aria-pressed]="form.tag_ids.includes(tag.id)"
                [style.--tone]="tag.color || 'var(--text-secondary)'" (click)="toggleTag(tag.id)">{{ tag.name }}</button>
            }
          </fieldset>
        }
        <div class="toggles">
          <label class="toggle">
            <input type="checkbox" name="estimated" [(ngModel)]="form.amount_estimated" />
            <span><strong>Importe estimado</strong><small class="muted">El importe real puede variar (luz, agua…). Se sustituye por el real al confirmar.</small></span>
          </label>
          @if (!form.amount_estimated) {
            <label class="toggle">
              <input type="checkbox" name="auto" [(ngModel)]="form.auto_confirm" />
              <span><strong>Confirmar automáticamente</strong><small class="muted">Crea la transacción en su fecha sin pedir confirmación.</small></span>
            </label>
          }
          @if (form.payment_type === 'expense') {
            <label class="toggle">
              <input type="checkbox" name="shared" [(ngModel)]="form.shared_expense" />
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
            {{ schedule() ? 'Guardar cambios' : 'Crear programación' }}
          </button>
        </footer>
      </form>
    </dialog>
  `,
  styles:
    AGENDA_DIALOG_STYLES +
    `
    dialog { width: min(600px, calc(100% - 32px)); }
    .types { align-self: stretch; }
    .types button { display: inline-flex; flex: 1; align-items: center; justify-content: center; gap: 6px; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; border: 0; }
    .tags legend { margin-bottom: 6px; padding: 0; }
    .tag { padding: 3px 10px; border: 1px solid var(--border-primary); border-radius: 999px; font: inherit; font-size: 13px; color: var(--text-secondary); background: none; cursor: pointer; }
    .tag.active { border-color: color-mix(in oklab, var(--tone) 40%, transparent); color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
    .toggles { display: flex; flex-direction: column; gap: 10px; }
  `,
})
export class AgendaScheduleForm implements OnInit {
  private readonly api = inject(AgendaApi);
  private readonly finance = inject(Finance);
  protected readonly tx = inject(Transactions);
  readonly schedule = input<Schedule | null>(null);
  readonly saved = output<void>();
  readonly closed = output<void>();

  protected readonly frequencies = FREQUENCIES;
  protected readonly paymentTypes: PaymentType[] = ['expense', 'income', 'transfer'];
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected form!: ScheduleInput;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly accounts = computed(() =>
    this.finance.allAccounts().filter((account) => account.capabilities.write && account.status !== 'disabled'),
  );
  protected readonly categories = computed(() => categoryOptions(this.tx.categories()));

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  ngOnInit(): void {
    this.form = this.initial(this.schedule());
  }

  protected frequency(value: string): string {
    return FREQUENCY_LABELS[value] ?? value;
  }

  protected typeLabel(value: PaymentType): string {
    return PAYMENT_TYPE_LABELS[value];
  }

  protected typeIcon(value: PaymentType): string {
    return TYPE_ICONS[value];
  }

  protected currency(): string {
    return this.finance.allAccounts().find((account) => account.id === this.form.account_id)?.currency ?? this.form.currency;
  }

  protected toggleTag(id: string): void {
    this.form.tag_ids = this.form.tag_ids.includes(id) ? this.form.tag_ids.filter((tag) => tag !== id) : [...this.form.tag_ids, id];
  }

  protected async save(): Promise<void> {
    const editing = this.schedule();
    const form = this.form;
    const account = this.finance.allAccounts().find((item) => item.id === form.account_id);
    let input: ScheduleInput;
    try {
      if (!form.title.trim()) throw new Error('Escribe un título');
      if (!account) throw new Error('Elige una cuenta');
      if (form.payment_type === 'transfer' && !form.target_account_id) throw new Error('Elige la cuenta de destino');
      if (form.payment_type === 'transfer' && form.target_account_id === form.account_id) throw new Error('Las cuentas deben ser distintas');
      if (!form.start_date) throw new Error('Elige la fecha');
      const transfer = form.payment_type === 'transfer';
      input = {
        ...form,
        title: form.title.trim(),
        amount: normalizeAmount(form.amount),
        currency: account.currency,
        end_date: form.frequency === 'once' ? null : form.end_date || null,
        target_account_id: transfer ? form.target_account_id : null,
        category_id: transfer ? null : form.category_id,
        merchant_id: transfer ? null : form.merchant_id,
        // Like classic: an estimated amount needs the real figure, so it is never confirmed automatically.
        auto_confirm: form.amount_estimated ? false : form.auto_confirm,
        shared_expense: form.payment_type === 'expense' && form.shared_expense,
      };
    } catch (err) {
      this.error.set(errorMessage(err));
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      if (editing) await this.api.update(editing.id, input);
      else await this.api.create(input);
      this.saved.emit();
      this.dialog().nativeElement.close();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  private initial(schedule: Schedule | null): ScheduleInput {
    if (schedule) {
      return {
        title: schedule.title,
        amount: String(Math.abs(Number(schedule.amount))),
        currency: schedule.currency,
        frequency: schedule.frequency as Frequency,
        start_date: schedule.start_date,
        end_date: schedule.end_date,
        account_id: schedule.account_id,
        target_account_id: schedule.target_account_id,
        category_id: schedule.category_id,
        merchant_id: schedule.merchant_id,
        payment_type: schedule.payment_type,
        auto_confirm: schedule.auto_confirm,
        amount_estimated: schedule.amount_estimated,
        shared_expense: schedule.shared_expense,
        tag_ids: [...(schedule.tag_ids ?? [])],
      };
    }
    const account = this.accounts()[0];
    return {
      title: '',
      amount: '',
      currency: account?.currency ?? 'EUR',
      frequency: 'monthly',
      start_date: isoDate(new Date()),
      end_date: null,
      account_id: account?.id ?? '',
      target_account_id: null,
      category_id: null,
      merchant_id: null,
      payment_type: 'expense',
      auto_confirm: false,
      amount_estimated: false,
      shared_expense: false,
      tag_ids: [],
    };
  }
}
