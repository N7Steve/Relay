import { Component, type OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AgendaApi, FREQUENCIES, type Frequency, PAYMENT_TYPE_LABELS, type Schedule, type ScheduleInput } from '../../core/agenda';
import { errorMessage } from '../../core/api';
import { Finance } from '../../core/finance';
import { isoDate, normalizeAmount } from '../../core/format';
import { FREQUENCY_LABELS, type PaymentType, isTransferBased } from '../../core/planning';
import { Transactions } from '../../core/transactions';
import { CategoryPicker, MerchantMark, MerchantPicker } from '../../shared/category-picker';
import { Icon } from '../../shared/icon';
import { CategoryPill, TagPill } from '../../shared/pills';
import { CatalogDialog } from '../settings/catalog-dialog';
import { Session } from '../../core/session';

import { TYPE_ICONS, TYPE_TONES } from './presentation';

/**
 * Creates or edits a scheduled payment (classic scheduled_payments/_form),
 * with the cards and pickers of the new-transaction drawer.
 * Loan-owned series never reach it: their contract is edited from the loan.
 */
@Component({
  selector: 'relay-agenda-schedule-form',
  imports: [FormsModule, Icon, CatalogDialog, CategoryPicker, CategoryPill, MerchantMark, MerchantPicker, TagPill],
  styles: `
    .schedule-form { display: flex; flex-direction: column; gap: 12px; }
    .schedule-form > .alert { margin: 0; }
    .schedule-options .txd-option { padding: 10px 0; }
    .schedule-options .txd-option:first-of-type { padding-top: 0; border-top: 0; }
    .schedule-options .txd-option:last-of-type { padding-bottom: 0; }
    .schedule-types { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .schedule-types .txd-nature-option--household_contribution.active {
      color: var(--color-violet-500);
      background-color: color-mix(in oklab, var(--color-violet-500) 12%, transparent);
    }
  `,
  template: `
    <relay-catalog-dialog [eyebrow]="schedule() ? 'Editar programación' : 'Nuevo pago programado'" icon="calendar-clock"
      [tone]="tone()" (closed)="closed.emit()">
      <form id="agenda-schedule-form" class="schedule-form" (ngSubmit)="save()">
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="receipt" />Movimiento</h3>
          <div class="txd-nature schedule-types" role="radiogroup" aria-label="Tipo de movimiento">
            @for (type of paymentTypes; track type) {
              <button type="button" role="radio" [class]="'txd-nature-option txd-nature-option--' + type"
                [class.active]="form.payment_type === type" [attr.aria-checked]="form.payment_type === type" (click)="setType(type)">
                <relay-icon [name]="typeIcon(type)" />{{ typeLabel(type) }}
              </button>
            }
          </div>
          <label class="form-field">
            <span class="form-field__label">Título</span>
            <input class="form-field__input" name="title" required [(ngModel)]="form.title"
              [placeholder]="form.payment_type === 'household_contribution' ? 'Ej. Aportación mensual' : form.payment_type === 'transfer' ? 'Ej. Ahorro mensual' : 'Ej. Alquiler'" />
          </label>
          @if (isTransferBased(form.payment_type)) {
            <div [class]="form.payment_type === 'transfer' ? 'txd-route-form' : 'form-grid'">
              <label class="form-field">
                <span class="form-field__label">{{ form.payment_type === 'transfer' ? 'Desde' : 'Cuenta personal de origen' }}</span>
                <select class="form-field__input" name="account" [ngModel]="form.account_id" (ngModelChange)="setSource($event)">
                  <option value="" disabled>Elige una cuenta</option>
                  @for (account of sourceAccounts(); track account.id) {
                    <option [value]="account.id">{{ account.name }}</option>
                  }
                </select>
              </label>
              @if (form.payment_type === 'transfer') {
                <button type="button" class="txd-swap" aria-label="Intercambiar origen y destino" title="Intercambiar" (click)="swapAccounts()">
                  <relay-icon name="arrow-left-right" />
                </button>
              }
              <label class="form-field">
                <span class="form-field__label">{{ form.payment_type === 'transfer' ? 'Hacia' : 'Cuenta del hogar' }}</span>
                <select class="form-field__input" name="target" [(ngModel)]="form.target_account_id">
                  <option [ngValue]="null" disabled>Elige una cuenta</option>
                  @for (account of targetAccounts(); track account.id) {
                    <option [ngValue]="account.id">{{ account.name }}</option>
                  }
                </select>
              </label>
            </div>
          } @else {
            <label class="form-field">
              <span class="form-field__label">Cuenta</span>
              <select class="form-field__input" name="account" [(ngModel)]="form.account_id">
                @for (account of accounts(); track account.id) {
                  <option [value]="account.id">{{ account.name }}</option>
                }
              </select>
            </label>
          }
          <label class="form-field">
            <span class="form-field__label">Importe</span>
            <span class="form-field__money">
              <input class="form-field__input" name="amount" inputmode="decimal" required placeholder="0,00" [(ngModel)]="form.amount" />
              <span class="muted">{{ currency() }}</span>
            </span>
          </label>
        </section>

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="calendar-days" />Calendario</h3>
          <label class="form-field">
            <span class="form-field__label">Frecuencia</span>
            <select class="form-field__input" name="frequency" [(ngModel)]="form.frequency">
              @for (value of frequencies; track value) {
                <option [value]="value">{{ frequency(value) }}</option>
              }
            </select>
          </label>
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
        </section>

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="shapes" />Clasificación</h3>
          @if (!isTransferBased(form.payment_type)) {
            <div class="txd-field">
              <span class="txd-label">Categoría</span>
              <button #categoryTrigger type="button" class="txd-select" [attr.aria-expanded]="pickingCategory()"
                (click)="pickingCategory.set(!pickingCategory())">
                <relay-category-pill [category]="selectedCategory()" />
                <relay-icon name="chevron-down" class="txd-select-caret" />
              </button>
              @if (pickingCategory()) {
                <relay-category-picker [anchor]="categoryTrigger" [selectedId]="form.category_id"
                  (picked)="form.category_id = $event" (closed)="pickingCategory.set(false)" />
              }
            </div>
            <div class="txd-field">
              <span class="txd-label">Comercio</span>
              <button #merchantTrigger type="button" class="txd-select" [attr.aria-expanded]="pickingMerchant()"
                (click)="pickingMerchant.set(!pickingMerchant())">
                @if (selectedMerchant(); as merchant) {
                  <relay-merchant-mark [name]="merchant.name" [logo]="merchant.logo_url" />
                  <span class="truncate">{{ merchant.name }}</span>
                } @else {
                  <span class="merchant-mark merchant-mark--empty"><relay-icon name="store" /></span>
                  <span class="muted">Sin comercio</span>
                }
                <relay-icon name="chevron-down" class="txd-select-caret" />
              </button>
              @if (pickingMerchant()) {
                <relay-merchant-picker [anchor]="merchantTrigger" [selectedId]="form.merchant_id"
                  (picked)="form.merchant_id = $event" (closed)="pickingMerchant.set(false)" />
              }
            </div>
          }
          <div class="txd-field txd-field--top">
            <span class="txd-label">Etiquetas</span>
            <div class="txd-tags">
              @for (tag of selectedTags(); track tag.id) {
                <button type="button" class="txd-tag" [attr.aria-label]="'Quitar etiqueta ' + tag.name" (click)="toggleTag(tag.id)">
                  <relay-tag-pill [tag]="tag" /><relay-icon name="x" class="txd-tag-x" />
                </button>
              }
              @if (availableTags().length) {
                <span class="popover-anchor">
                  <button type="button" class="txd-add" [attr.aria-expanded]="addingTag()" (click)="addingTag.set(!addingTag())">
                    <relay-icon name="plus" />Añadir
                  </button>
                  @if (addingTag()) {
                    <div class="popover popover--menu txd-tag-menu" role="menu" animate.leave="motion-pop-out">
                      @for (tag of availableTags(); track tag.id) {
                        <button type="button" role="menuitem" (click)="toggleTag(tag.id); addingTag.set(false)">
                          <span class="txd-swatch" [style.--pill]="tag.color || '#737373'"></span>{{ tag.name }}
                        </button>
                      }
                    </div>
                    <div class="menu-scrim" (click)="addingTag.set(false)"></div>
                  }
                </span>
              } @else if (!selectedTags().length) {
                <span class="muted small">No hay etiquetas creadas.</span>
              }
            </div>
          </div>
        </section>

        <section class="txd-card schedule-options">
          <h3 class="txd-card-title"><relay-icon name="settings" />Opciones</h3>
          <label class="txd-option">
            <span class="txd-option-text">
              <strong>Importe estimado</strong>
              <small>El importe real puede variar (luz, agua…). Se sustituye por el real al confirmar.</small>
            </span>
            <input type="checkbox" class="txd-switch" name="estimated" [(ngModel)]="form.amount_estimated" />
          </label>
          @if (!form.amount_estimated) {
            <label class="txd-option">
              <span class="txd-option-text">
                <strong>Confirmar automáticamente</strong>
                <small>Crea la transacción en su fecha sin pedir confirmación.</small>
              </span>
              <input type="checkbox" class="txd-switch" name="auto" [(ngModel)]="form.auto_confirm" />
            </label>
          }
          @if (form.payment_type === 'expense' && sharedExpenses()) {
            <label class="txd-option">
              <span class="txd-option-text">
                <strong>Gasto compartido</strong>
                <small>Se reparte con el resto del hogar.</small>
              </span>
              <input type="checkbox" class="txd-switch" name="shared" [(ngModel)]="form.shared_expense" />
            </label>
          }
        </section>
      </form>
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
      <button dialog-actions type="submit" form="agenda-schedule-form" class="button button--primary" [disabled]="saving()">
        @if (saving()) {
          <relay-icon name="loader-circle" class="spin" />
        }
        {{ schedule() ? 'Guardar cambios' : 'Crear programación' }}
      </button>
    </relay-catalog-dialog>
  `,
})
export class AgendaScheduleForm implements OnInit {
  private readonly api = inject(AgendaApi);
  private readonly finance = inject(Finance);
  private readonly tx = inject(Transactions);
  protected readonly sharedExpenses = inject(Session).sharedExpenses;
  readonly schedule = input<Schedule | null>(null);
  readonly saved = output<void>();
  readonly closed = output<void>();

  protected readonly frequencies = FREQUENCIES;
  protected readonly paymentTypes: PaymentType[] = ['expense', 'income', 'transfer', 'household_contribution'];
  protected readonly isTransferBased = isTransferBased;
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pickingCategory = signal(false);
  protected readonly pickingMerchant = signal(false);
  protected readonly addingTag = signal(false);
  protected form!: ScheduleInput;

  protected readonly accounts = computed(() =>
    this.finance.allAccounts().filter((account) => account.capabilities.write && account.status !== 'disabled'),
  );

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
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

  protected tone(): string {
    return TYPE_TONES[this.form.payment_type];
  }

  protected setType(type: PaymentType): void {
    this.form.payment_type = type;
    const sources = this.sourceAccounts();
    const source = sources.find((account) => account.id === this.form.account_id) ?? sources[0];
    this.setSource(source?.id ?? '');
  }

  protected setSource(id: string): void {
    this.form.account_id = id;
    if (!this.targetAccounts().some((account) => account.id === this.form.target_account_id)) {
      this.form.target_account_id = null;
    }
  }

  protected currency(): string {
    return this.finance.allAccounts().find((account) => account.id === this.form.account_id)?.currency ?? this.form.currency;
  }

  protected targetAccounts() {
    const household = this.form.payment_type === 'household_contribution';
    return this.accounts().filter((account) => account.id !== this.form.account_id && (!household || account.household));
  }

  protected sourceAccounts() {
    if (this.form.payment_type !== 'household_contribution') return this.accounts();
    return this.accounts().filter((account) => !account.household && !!account.owner);
  }

  protected swapAccounts(): void {
    const target = this.form.target_account_id;
    if (!target) return;
    this.form.target_account_id = this.form.account_id;
    this.form.account_id = target;
  }

  protected selectedCategory() {
    return this.tx.categories().find((category) => category.id === this.form.category_id) ?? null;
  }

  protected selectedMerchant() {
    return this.tx.merchants().find((merchant) => merchant.id === this.form.merchant_id) ?? null;
  }

  protected selectedTags() {
    return this.tx.tags().filter((tag) => this.form.tag_ids.includes(tag.id));
  }

  protected availableTags() {
    return this.tx.tags().filter((tag) => !this.form.tag_ids.includes(tag.id));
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
      const transfer = isTransferBased(form.payment_type);
      if (transfer && !form.target_account_id) throw new Error('Elige la cuenta de destino');
      if (transfer && form.target_account_id === form.account_id) throw new Error('Las cuentas deben ser distintas');
      if (!form.start_date) throw new Error('Elige la fecha');
      const previousTransfer = editing && isTransferBased(editing.payment_type) ? editing : null;
      input = {
        ...form,
        title: form.title.trim(),
        amount: normalizeAmount(form.amount),
        currency: editing?.account_id === account.id ? editing.currency : account.currency,
        end_date: form.frequency === 'once' ? null : form.end_date || null,
        target_account_id: transfer ? form.target_account_id : null,
        category_id: transfer ? previousTransfer?.category_id ?? null : form.category_id,
        merchant_id: transfer ? previousTransfer?.merchant_id ?? null : form.merchant_id,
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
      this.closed.emit();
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
