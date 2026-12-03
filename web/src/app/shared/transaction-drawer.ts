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
import { RouterLink } from '@angular/router';
import { Api, errorMessage } from '../core/api';
import { type Account, Finance } from '../core/finance';
import { formatMoney, isoDate, minorUnits, normalizeAmount, toDecimal } from '../core/format';
import { storedSignal } from '../core/prefs';
import {
  type EditableField,
  type Transaction,
  type TransactionChanges,
  Transactions,
  isSplitParent,
} from '../core/transactions';
import { AccountLogo } from './account-logo';
import { CategoryPicker, MerchantMark, MerchantPicker } from './category-picker';
import { Icon } from './icon';
import { CategoryPill, TagPill, TransactionAvatar, operationOf, valuationLook } from './pills';
import { TransactionMatchDialog, TransactionScheduleDialog, TransactionSplitDialog, TransactionTradeDialog } from './transaction-actions';
import { TransactionAttachments } from './transaction-attachments';
import { Session, type SessionUser } from '../core/session';

export type DrawerResult =
  | { kind: 'saved'; transaction: Transaction }
  | { kind: 'created'; transaction: Transaction | null }
  | { kind: 'deleted'; id: string }
  /** Other movements changed too (split, transfer match, trade): reload the list. */
  | { kind: 'reshaped' };

const longDate = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** How each transfer kind reads in the detail (Transaction#kind). */
export const TRANSFER_KIND_LABELS: Record<string, string> = {
  funds_movement: 'Movimiento entre cuentas',
  cc_payment: 'Pago de tarjeta',
  loan_payment: 'Pago de préstamo',
  investment_contribution: 'Aportación a inversión',
  transfer_to_excluded: 'Salida a cuenta excluida',
  transfer_from_excluded: 'Entrada desde cuenta excluida',
};

const TRANSFER_TONE = '#444CE7';

export const FORECAST_OPTIONS = [
  { value: 'normal', label: 'Normal', short: '' },
  { value: 'exceptional_once', label: 'Puntual, no prever', short: 'Puntual' },
  { value: 'irregular_recurring', label: 'Irregular, provisionar en el año', short: 'Irregular' },
];

interface TransactionDetail {
  id: string;
  excluded: boolean;
  import_protected: boolean;
  transaction: {
    shared_expense: boolean;
    forecast_behavior: string | null;
    household_adjustment: boolean;
    household_user_ids: string[] | null;
  };
  /** Set when the movement reaches a household account (get_transaction). */
  household?: HouseholdContributionState | null;
}

/** «Aportación al hogar» of a movement: the household inflow it is or pays into. */
interface HouseholdContributionState {
  account_id: string;
  inflow_transaction_id: string;
  contribution: boolean;
  contributor_id: string | null;
  purpose: 'common' | 'specific' | null;
  suggested_contributor_id: string | null;
  declined: boolean;
}

/** Editable options of a transaction beyond the list fields; `id` is the entry id classic Relay uses in URLs. */
export interface TransactionOptions {
  id: string;
  excluded: boolean;
  import_protected: boolean;
  shared_expense: boolean;
  forecast_behavior: string;
  household_adjustment: boolean;
  household_user_ids: string[] | null;
}

interface HouseholdInfo {
  account_id: string;
  members: { user_id: string; name: string }[];
}

/**
 * «Aportación · Daniel», as HouseholdContribution.name_for: the contributor's first name, then last
 * name, then the email's local part. Another member only has a display name; its first word stands in.
 */
export function contributionName(
  member: { user_id: string; name: string },
  me: Pick<SessionUser, 'id' | 'first_name' | 'last_name' | 'email'> | null | undefined,
): string {
  const label =
    me?.id === member.user_id
      ? me.first_name?.trim() || me.last_name?.trim() || me.email.split('@')[0]
      : member.name.trim().split(/\s+/)[0];
  return `Aportación · ${label}`;
}

type AccountLike = Pick<Account, 'name' | 'logo_url' | 'account_type'> & { id: string };

/**
 * Transaction detail as a right-hand drawer. A hero with what matters (who,
 * how much, when; for transfers the route between both accounts), then cards
 * for the movement, its classification and notes. Each field saves as soon as
 * it changes (only the fields the API allows). Without a transaction it
 * creates a new one.
 */
@Component({
  selector: 'relay-transaction-drawer',
  imports: [
    FormsModule,
    RouterLink,
    AccountLogo,
    CategoryPicker,
    MerchantMark,
    MerchantPicker,
    Icon,
    CategoryPill,
    TagPill,
    TransactionAvatar,
    TransactionAttachments,
    TransactionMatchDialog,
    TransactionScheduleDialog,
    TransactionSplitDialog,
    TransactionTradeDialog,
  ],
  styles: `
    button.txd-link { width: 100%; border: 0; font: inherit; font-size: 13px; font-weight: var(--font-weight-medium); text-align: left;
      color: var(--text-primary); background: none; cursor: pointer; }
    button.txd-link:disabled { opacity: 0.5; cursor: default; }
  `,
  template: `
    <dialog #dialog class="drawer" [class.drawer--center]="!transaction()" (cancel)="onCancel($event)" (mousedown)="pressStart = $event.target" (click)="onBackdrop($event)">
      <div class="drawer-panel txd">
        <header class="txd-top">
          <span class="txd-eyebrow">
            @if (!transaction()) {
              {{ isNewTransfer() ? 'Nueva transferencia' : 'Nueva transacción' }}
            } @else if (transfer()) {
              <relay-icon name="arrow-left-right" />{{ transferKind() }}
            } @else if (current()!.native_operation === 'valuation') {
              <relay-icon name="chart-line" />Valoración
            } @else if (current()!.kind === 'loan_interest') {
              <relay-icon name="percent" />Intereses del préstamo
            } @else {
              {{ current()!.classification === 'income' ? 'Ingreso' : 'Gasto' }}
            }
          </span>
          <span class="txd-status" aria-live="polite">
            @if (saving()) {
              <relay-icon name="loader-circle" class="spin" />Guardando
            } @else if (saved()) {
              <relay-icon name="circle-check" />Guardado
            }
          </span>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="close()"><relay-icon name="x" /></button>
        </header>

        @if (current(); as tx) {
          @if (transfer(); as route) {
            <section class="txd-hero txd-hero--transfer" [style.--tone]="tone()">
              <p class="txd-amount privacy-sensitive">{{ absolute(tx) }}</p>
              <p class="txd-date">{{ dateLabel(tx.date) }}</p>
              <div class="txd-route">
                @for (side of [route.from, route.to]; track $index) {
                  @if ($index === 1) {
                    <span class="txd-route-arrow" aria-label="hacia"><relay-icon name="arrow-right" /></span>
                  }
                  @if (side; as account) {
                    <a class="txd-route-account" [routerLink]="['/accounts', account.id]" (click)="close()">
                      <relay-account-logo [account]="account" size="md" />
                      <span class="txd-route-text">
                        <small>{{ $index ? 'Destino' : 'Origen' }}</small>
                        <strong class="truncate">{{ account.name }}</strong>
                      </span>
                    </a>
                  } @else {
                    <span class="txd-route-account txd-route-account--unknown">
                      <span class="txd-route-text"><small>{{ $index ? 'Destino' : 'Origen' }}</small><strong>Cuenta externa</strong></span>
                    </span>
                  }
                }
              </div>
              @if (route.received; as received) {
                <p class="txd-note small">Recibido en destino: <span class="privacy-sensitive">{{ received }}</span></p>
              }
            </section>
          } @else {
            <section class="txd-hero" [style.--tone]="tone()">
              <relay-transaction-avatar [transaction]="tx" class="txd-avatar" />
              <div class="txd-hero-text">
                <h2 class="txd-name">{{ tx.name }}</h2>
                <p class="txd-amount privacy-sensitive" [class.amount--income]="tx.signed_amount_cents > 0">
                  {{ signed(tx) }}<span class="txd-currency">{{ tx.currency }}</span>
                </p>
                <p class="txd-date">{{ dateLabel(tx.date) }}</p>
              </div>
              <div class="txd-facts">
                <a class="txd-fact" [routerLink]="['/accounts', tx.account.id]" (click)="close()">
                  <relay-icon name="wallet" />{{ tx.account.name }}
                </a>
                @if (tx.merchant; as merchant) {
                  <span class="txd-fact"><relay-icon name="store" />{{ merchant.name }}</span>
                }
                @if (tx.shared_expense && sharedExpenses()) {
                  <span class="txd-fact"><relay-icon name="users" />Gasto compartido</span>
                }
                @if (tx.counterparty_owner; as owner) {
                  <span class="txd-fact"><relay-icon name="user" />{{ owner.name }}</span>
                }
                @if (tx.excluded) {
                  <span class="txd-fact txd-fact--muted"><relay-icon name="eye-off" />Excluida de informes</span>
                }
              </div>
            </section>
          }
        }

        @if (error()) {
          <p class="alert alert--error txd-alert" role="alert">{{ error() }}</p>
        }
        @if (notice(); as message) {
          <p class="alert alert--ok txd-alert" role="status"><relay-icon name="circle-check" />{{ message }}</p>
        }

        <div class="txd-body">
          <section class="txd-card">
            <h3 class="txd-card-title"><relay-icon name="receipt" />Movimiento</h3>
            @if (!transaction()) {
              <div class="txd-nature txd-nature--three" role="radiogroup" aria-label="Tipo de movimiento">
                <button type="button" role="radio" class="txd-nature-option txd-nature-option--expense" [class.active]="newMode() === 'expense'"
                  [attr.aria-checked]="newMode() === 'expense'" (click)="setMode('expense')">
                  <relay-icon name="arrow-up-right" />Gasto
                </button>
                <button type="button" role="radio" class="txd-nature-option txd-nature-option--income" [class.active]="newMode() === 'income'"
                  [attr.aria-checked]="newMode() === 'income'" (click)="setMode('income')">
                  <relay-icon name="arrow-down-left" />Ingreso
                </button>
                <button type="button" role="radio" class="txd-nature-option txd-nature-option--transfer" [class.active]="newMode() === 'transfer'"
                  [attr.aria-checked]="newMode() === 'transfer'" (click)="setMode('transfer')">
                  <relay-icon name="arrow-left-right" />Transferencia
                </button>
              </div>
              @if (isNewTransfer()) {
                <div class="txd-route-form">
                  <label class="form-field">
                    <span class="form-field__label">Desde</span>
                    <select class="form-field__input" name="account" [ngModel]="accountId()" (ngModelChange)="accountId.set($event)">
                      @for (account of writableAccounts(); track account.id) {
                        <option [value]="account.id">{{ account.name }}</option>
                      }
                    </select>
                  </label>
                  <button type="button" class="txd-swap" aria-label="Intercambiar origen y destino" title="Intercambiar" (click)="swapAccounts()">
                    <relay-icon name="arrow-left-right" />
                  </button>
                  <label class="form-field">
                    <span class="form-field__label">Hacia</span>
                    <select class="form-field__input" name="destination" [ngModel]="destinationId()" (ngModelChange)="destinationId.set($event)">
                      <option value="" disabled>Elige una cuenta</option>
                      @for (account of destinationAccounts(); track account.id) {
                        <option [value]="account.id">{{ account.name }}</option>
                      }
                    </select>
                  </label>
                </div>
                @if (newContributor(); as member) {
                  <label class="txd-option txd-option--flat">
                    <span class="txd-option-text">
                      <strong>Aportación al hogar</strong>
                      <small>{{ newContribution()
                        ? 'Cuenta en lo que ' + member.name + ' aporta al fondo común. Relay le pone el nombre y no lleva categoría ni etiquetas.'
                        : 'No contará como aportación: ponle nombre y clasifícala como cualquier transferencia.' }}</small>
                    </span>
                    <input type="checkbox" class="txd-switch" name="household_contribution" [checked]="newContribution()" [disabled]="saving()"
                      (change)="newContribution.set($any($event.target).checked)" />
                  </label>
                }
              } @else {
                <label class="form-field">
                  <span class="form-field__label">Cuenta</span>
                  <select class="form-field__input" name="account" [ngModel]="accountId()" (ngModelChange)="accountId.set($event)">
                    @for (account of writableAccounts(); track account.id) {
                      <option [value]="account.id">{{ account.name }}</option>
                    }
                  </select>
                </label>
              }
            }
            @if (contributionLocked()) {
              <label class="form-field">
                <span class="form-field__label">Descripción</span>
                <input class="form-field__input" name="name" readonly [value]="contributionName()" />
              </label>
            } @else if (can('name')) {
              <label class="form-field">
                <span class="form-field__label">Descripción</span>
                <input class="form-field__input" name="name" [placeholder]="isNewTransfer() ? 'Opcional, p. ej. Ahorro mensual' : 'Ej. Compra semanal'"
                  [(ngModel)]="name" (change)="commit('name')" />
              </label>
            }
            @if (transaction() && can('amount') && !transfer()) {
              <div class="txd-nature" role="radiogroup" aria-label="Tipo">
                <button type="button" role="radio" class="txd-nature-option txd-nature-option--expense" [class.active]="nature() === 'expense'"
                  [attr.aria-checked]="nature() === 'expense'" (click)="setNature('expense')">
                  <relay-icon name="arrow-up-right" />Gasto
                </button>
                <button type="button" role="radio" class="txd-nature-option txd-nature-option--income" [class.active]="nature() === 'income'"
                  [attr.aria-checked]="nature() === 'income'" (click)="setNature('income')">
                  <relay-icon name="arrow-down-left" />Ingreso
                </button>
              </div>
            }
            @if (can('amount') || can('date')) {
              <div class="form-grid">
                @if (can('amount')) {
                  <label class="form-field">
                    <span class="form-field__label">Importe</span>
                    <span class="form-field__money">
                      <input class="form-field__input" name="amount" inputmode="decimal" placeholder="0,00" [(ngModel)]="amount" (change)="commit('amount')" />
                      <span class="muted">{{ currency() }}</span>
                    </span>
                  </label>
                }
                @if (can('date')) {
                  <label class="form-field">
                    <span class="form-field__label">Fecha</span>
                    <input class="form-field__input" type="date" name="date" [max]="today" [(ngModel)]="date" (change)="commit('date')" />
                  </label>
                }
              </div>
            }
            @if (transferAmountEditable()) {
              <label class="form-field">
                <span class="form-field__label">Importe</span>
                <span class="form-field__money">
                  <input class="form-field__input" name="transfer_amount" inputmode="decimal" placeholder="0,00" [disabled]="saving()"
                    [(ngModel)]="amount" (change)="commitTransferAmount()" />
                  <span class="muted">{{ currency() }}</span>
                </span>
              </label>
            }
            @if (isNewTransfer() && crossCurrency()) {
              <label class="form-field">
                <span class="form-field__label">Tipo de cambio ({{ currency() }} → {{ destinationCurrency() }})</span>
                <input class="form-field__input" name="exchange_rate" inputmode="decimal" placeholder="Automático si lo dejas vacío" [(ngModel)]="exchangeRate" />
              </label>
            }
            @if (current(); as tx) {
              @if (tx.native_operation === 'valuation') {
                <dl class="txd-facts-list">
                  <div><dt>Cambio</dt><dd>{{ valuationLabel(tx) }}</dd></div>
                  <div><dt>Fecha</dt><dd>{{ dateLabel(tx.date) }}</dd></div>
                  <div><dt>Cuenta</dt><dd>{{ tx.account.name }}</dd></div>
                </dl>
                @if (tx.investment_value_target && canRevalue()) {
                  <div class="form-grid">
                    <label class="form-field">
                      <span class="form-field__label">Valor total de la cartera</span>
                      <span class="form-field__money">
                        <input class="form-field__input" name="portfolio_value" inputmode="decimal" placeholder="0,00" [(ngModel)]="portfolioValue" />
                        <span class="muted">{{ tx.currency }}</span>
                      </span>
                    </label>
                    <label class="form-field">
                      <span class="form-field__label">Fecha</span>
                      <input class="form-field__input" type="date" name="portfolio_date" [max]="today" [(ngModel)]="portfolioDate" />
                    </label>
                  </div>
                  <button type="button" class="button button--secondary button--small" [disabled]="saving() || !portfolioValue.trim() || !portfolioDate"
                    (click)="revalue(tx)"><relay-icon name="chart-line" />Actualizar valor</button>
                } @else if (tx.investment_value_target) {
                  <p class="txd-hint small"><relay-icon name="chart-line" />Valor registrado de la cartera: <span class="privacy-sensitive">{{ money(tx.investment_value_target, tx.currency) }}</span></p>
                } @else {
                  <p class="txd-hint small"><relay-icon name="info" />Ajuste de valor histórico: se conservan su fecha e importe originales.</p>
                }
              } @else if (!can('name') && !can('amount') && !can('date')) {
                <dl class="txd-facts-list">
                  <div><dt>Descripción</dt><dd>{{ tx.name }}</dd></div>
                  <div><dt>Fecha</dt><dd>{{ dateLabel(tx.date) }}</dd></div>
                  <div><dt>Cuenta</dt><dd>{{ tx.account.name }}</dd></div>
                </dl>
                @if (!tx.locked_by) {
                  <p class="txd-hint small"><relay-icon name="lock" />Movimiento sincronizado: el importe y la fecha vienen del banco.</p>
                }
              }
              @if (lockHint(tx); as hint) {
                <p class="txd-hint small"><relay-icon name="lock" />{{ hint }}</p>
              }
            }
          </section>

          @if (!transfer() || can('category_id') || can('tag_ids') || current()?.tags?.length) {
            <section class="txd-card">
              <h3 class="txd-card-title"><relay-icon name="shapes" />Clasificación</h3>
              @if (!transfer()) {
                @if (fixedOperation(); as operation) {
                  <div class="txd-field">
                    <span class="txd-label">Tipo</span>
                    <relay-category-pill [operation]="operation" />
                  </div>
                } @else {
                <div class="txd-field">
                  <span class="txd-label">Categoría</span>
                  @if (can('category_id')) {
                    <button #categoryTrigger type="button" class="txd-select" [attr.aria-expanded]="pickingCategory()"
                      (click)="pickingCategory.set(!pickingCategory())">
                      <relay-category-pill [category]="selectedCategory()" />
                      <relay-icon name="chevron-down" class="txd-select-caret" />
                    </button>
                    @if (pickingCategory()) {
                      <relay-category-picker [anchor]="categoryTrigger" [selectedId]="categoryId() || null"
                        (picked)="categoryId.set($event ?? ''); commit('category_id')" (closed)="pickingCategory.set(false)" />
                    }
                  } @else {
                    <relay-category-pill [category]="current()?.category ?? null" />
                  }
                </div>
                }
                @if (can('merchant_id') && !isNewTransfer()) {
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
                      <relay-merchant-picker [anchor]="merchantTrigger" [selectedId]="merchantId() || null"
                        (picked)="merchantId.set($event ?? ''); commit('merchant_id')" (closed)="pickingMerchant.set(false)" />
                    }
                  </div>
                } @else if (current()?.merchant; as merchant) {
                  <div class="txd-field">
                    <span class="txd-label">Comercio</span>
                    <span class="txd-static"><relay-merchant-mark [name]="merchant.name" [logo]="merchant.logo_url" />{{ merchant.name }}</span>
                  </div>
                }
              }
              <div class="txd-field txd-field--top">
                <span class="txd-label">Etiquetas</span>
                <div class="txd-tags">
                  @if (can('tag_ids')) {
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
                  } @else {
                    @for (tag of current()?.tags ?? []; track tag.id) {
                      <relay-tag-pill [tag]="tag" />
                    } @empty {
                      <span class="muted small">Sin etiquetas</span>
                    }
                  }
                </div>
              </div>
            </section>
          }

          @if (can('notes')) {
            <section class="txd-card">
              <h3 class="txd-card-title"><relay-icon name="notebook-pen" />Notas</h3>
              <textarea class="txd-notes" name="notes" rows="4" placeholder="Añade una nota para recordar este movimiento…"
                aria-label="Notas" [(ngModel)]="notes" (change)="commit('notes')"></textarea>
            </section>
          } @else if (current()?.notes) {
            <section class="txd-card">
              <h3 class="txd-card-title"><relay-icon name="notebook-pen" />Notas</h3>
              <p class="txd-notes-text">{{ current()!.notes }}</p>
            </section>
          }

          @if (current(); as tx) {
            <relay-transaction-attachments [transactionId]="tx.id" [canAttach]="can('notes')" [canDelete]="accountWritable()" />
          }

          @if (current() && hasOptions() && options(); as extra) {
            <section class="txd-card txd-card--options">
              <button type="button" class="txd-disclosure" [attr.aria-expanded]="advancedOpen()" (click)="toggleAdvanced()">
                <span class="txd-card-title"><relay-icon name="settings" />Más opciones</span>
                <span class="txd-disclosure-summary muted small">{{ optionsSummary() }}</span>
                <relay-icon name="chevron-down" class="disclosure-caret" />
              </button>
              @if (advancedOpen()) {
                <div class="txd-options motion-expand" animate.leave="motion-collapse">
                  @if (can('shared_expense')) {
                    <label class="txd-option">
                      <span class="txd-option-text">
                        <strong>Gasto compartido</strong>
                        <small>Lo pagas tú pero se reparte con otras personas; ajusta tus gastos en los informes.</small>
                      </span>
                      <input type="checkbox" class="txd-switch" [checked]="extra.shared_expense" [disabled]="saving()"
                        (change)="setOption({ shared_expense: $any($event.target).checked })" />
                    </label>
                  }
                  @if (can('forecast_behavior')) {
                    <label class="txd-option">
                      <span class="txd-option-text">
                        <strong>Comportamiento en previsiones</strong>
                        <small>Marca los pagos puntuales para que no se repitan en las previsiones.</small>
                      </span>
                      <select class="txd-option-select" [disabled]="saving()" [value]="extra.forecast_behavior"
                        (change)="setOption({ forecast_behavior: $any($event.target).value })">
                        @for (option of forecastOptions; track option.value) {
                          <option [value]="option.value" [selected]="option.value === extra.forecast_behavior">{{ option.label }}</option>
                        }
                      </select>
                    </label>
                  }
                  @if (can('excluded')) {
                    <label class="txd-option">
                      <span class="txd-option-text">
                        <strong>Excluir de informes</strong>
                        <small>No cuenta en cálculos, presupuestos ni informes.</small>
                      </span>
                      <input type="checkbox" class="txd-switch" [checked]="extra.excluded" [disabled]="saving()"
                        (change)="setOption({ excluded: $any($event.target).checked })" />
                    </label>
                  }
                  @if (can('import_protected')) {
                    <label class="txd-option">
                      <span class="txd-option-text">
                        <strong>Proteger frente a importaciones</strong>
                        <small>Las sincronizaciones e importaciones no cambiarán este movimiento.</small>
                      </span>
                      <input type="checkbox" class="txd-switch" [checked]="extra.import_protected" [disabled]="saving()"
                        (change)="setOption({ import_protected: $any($event.target).checked })" />
                    </label>
                  }
                  @if (contribution(); as state) {
                    <div class="txd-option txd-option--stack">
                      <label class="txd-option txd-option--flat">
                        <span class="txd-option-text">
                          <strong>Aportación al hogar</strong>
                          <small>{{ state.contribution
                            ? 'Cuenta en lo que ' + (contributorName(state.contributor_id) ?? 'este miembro') + ' aporta al fondo común.'
                            : 'Desmárcalo para ajustes u otros ingresos que no son aportaciones; no contará en las métricas del hogar.' }}</small>
                        </span>
                        <input type="checkbox" class="txd-switch" [checked]="state.contribution || pickingContributor()" [disabled]="saving()"
                          (change)="setContribution($any($event.target).checked)" />
                      </label>
                      @if ((state.contribution || pickingContributor()) && contributionMembers().length) {
                        <label class="form-field">
                          <span class="form-field__label">Quién aporta</span>
                          <select class="form-field__input" [disabled]="saving()" (change)="recordContribution($any($event.target).value)">
                            @if (!state.contributor_id) {
                              <option value="" selected disabled>Elige un miembro</option>
                            }
                            @for (member of contributionMembers(); track member.user_id) {
                              <option [value]="member.user_id" [selected]="member.user_id === state.contributor_id">{{ member.name }}</option>
                            }
                          </select>
                        </label>
                      }
                    </div>
                  }
                  @if (householdEditable() && household(); as home) {
                    <label class="txd-option">
                      <span class="txd-option-text">
                        <strong>Ajuste del hogar</strong>
                        <small>Una salida hacia un miembro marcada así es una compensación: cambia el saldo, pero no cuenta en lo que cada uno aporta.</small>
                      </span>
                      <input type="checkbox" class="txd-switch" [checked]="extra.household_adjustment" [disabled]="saving()"
                        (change)="setOption({ household_adjustment: $any($event.target).checked })" />
                    </label>
                    <div class="txd-option txd-option--stack">
                      <span class="txd-option-text">
                        <strong>Reparto del hogar</strong>
                        <small>Quién comparte este movimiento. Sin marcar, se reparte entre todos.</small>
                      </span>
                      <div class="txd-members">
                        @for (member of home.members; track member.user_id) {
                          <button type="button" class="txd-member" [class.active]="splitIds().has(member.user_id)"
                            [attr.aria-pressed]="splitIds().has(member.user_id)" [disabled]="saving()" (click)="toggleSplit(member.user_id)">
                            <relay-icon [name]="splitIds().has(member.user_id) ? 'circle-check' : 'user'" />{{ member.name }}
                          </button>
                        }
                      </div>
                    </div>
                  }
                  @if (actions(); as available) {
                    <div class="txd-links">
                      @if (available.schedule) {
                        <button type="button" class="txd-link" [disabled]="saving()" (click)="action.set('schedule')">
                          <relay-icon name="repeat" />Crear pago recurrente
                        </button>
                      }
                      @if (available.split) {
                        <button type="button" class="txd-link" [disabled]="saving()" (click)="action.set('split')">
                          <relay-icon name="split" />Dividir transacción
                        </button>
                      }
                      @if (available.unsplit) {
                        <button type="button" class="txd-link" [disabled]="saving()" (click)="unsplit()">
                          <relay-icon name="undo-2" />{{ confirmUnsplit() ? '¿Seguro? Se borrarán sus partes' : 'Deshacer división' }}
                        </button>
                      }
                      @if (available.match) {
                        <button type="button" class="txd-link" [disabled]="saving()" (click)="action.set('match')">
                          <relay-icon name="arrow-left-right" />Vincular con transferencia o pago
                        </button>
                      }
                      @if (available.trade) {
                        <button type="button" class="txd-link" [disabled]="saving()" (click)="action.set('trade')">
                          <relay-icon name="chart-line" />Convertir en operación de valores
                        </button>
                      }
                    </div>
                  }
                </div>
              }
            </section>
          }

          @if (current() && canDelete()) {
            <section class="txd-card txd-card--danger">
              <div class="txd-danger">
                <div>
                  <h4>Eliminar transacción</h4>
                  <p class="muted small">Se borrará de la cuenta y se recalcularán los saldos.</p>
                </div>
                <button type="button" class="button button--outline-danger" [disabled]="saving()" (click)="remove()">
                  <relay-icon name="trash-2" />{{ confirmDelete() ? '¿Seguro?' : 'Eliminar' }}
                </button>
              </div>
            </section>
          }
        </div>

        @if (!transaction()) {
          <footer class="txd-footer">
            <button type="button" class="button button--secondary" (click)="close()">Cancelar</button>
            <button type="button" class="button button--primary" [disabled]="saving()" (click)="create()">
              <relay-icon [name]="isNewTransfer() ? 'arrow-left-right' : 'plus'" />{{ isNewTransfer() ? 'Crear transferencia' : 'Crear transacción' }}
            </button>
          </footer>
        }
      </div>
    </dialog>

    @if (current(); as tx) {
      @switch (action()) {
        @case ('schedule') {
          <relay-transaction-schedule-dialog [transaction]="tx" (done)="notice.set($event)" (closed)="action.set(null)" />
        }
        @case ('split') {
          <relay-transaction-split-dialog [transaction]="tx" (done)="afterAction(tx, $event, true)" (closed)="action.set(null)" />
        }
        @case ('match') {
          <relay-transaction-match-dialog [transaction]="tx" (done)="afterAction(tx, $event)" (closed)="action.set(null)" />
        }
        @case ('trade') {
          <relay-transaction-trade-dialog [transaction]="tx" (done)="afterAction(tx, $event)" (closed)="action.set(null)" />
        }
      }
    }
  `,
})
export class TransactionDrawer {
  protected readonly tx = inject(Transactions);
  private readonly session = inject(Session);
  protected readonly sharedExpenses = this.session.sharedExpenses;
  private readonly finance = inject(Finance);
  /** The transaction to show; null opens the creation form. */
  readonly transaction = input<Transaction | null>(null);
  readonly defaultAccountId = input<string | undefined>();
  /** What the creation form starts as: a portfolio's «Aportar» and «Retirar» open a transfer. */
  readonly initialMode = input<'expense' | 'income' | 'transfer'>('expense');
  /** Destination a new transfer starts with. */
  readonly defaultDestinationId = input<string | undefined>();
  readonly changed = output<DrawerResult>();
  readonly closed = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected pressStart: EventTarget | null = null;
  protected readonly today = isoDate(new Date());

  protected name = '';
  protected amount = '';
  protected date = isoDate(new Date());
  protected notes = '';
  protected readonly nature = signal<'income' | 'expense'>('expense');
  protected readonly categoryId = signal('');
  protected readonly merchantId = signal('');
  protected readonly accountId = signal('');
  protected readonly tagIds = signal(new Set<string>());
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly confirmDelete = signal(false);
  protected readonly pickingCategory = signal(false);
  protected readonly addingTag = signal(false);
  protected readonly pickingMerchant = signal(false);
  /** What "Nueva" creates: an expense, an income or a transfer between two accounts. */
  protected readonly newMode = signal<'expense' | 'income' | 'transfer'>('expense');
  protected readonly isNewTransfer = computed(() => !this.transaction() && this.newMode() === 'transfer');
  protected readonly destinationId = signal('');
  protected exchangeRate = '';
  protected readonly destinationAccounts = computed(() =>
    this.finance.allAccounts().filter((account) => account.id !== this.accountId() && account.status !== 'disabled' && account.capabilities.write),
  );
  protected readonly destinationCurrency = computed(
    () => this.finance.allAccounts().find((account) => account.id === this.destinationId())?.currency ?? '',
  );
  protected readonly crossCurrency = computed(() => !!this.destinationCurrency() && this.destinationCurrency() !== this.currency());
  /** Members of the household account a new transfer goes to (get_household). */
  private readonly destinationHousehold = signal<HouseholdInfo | null>(null);
  /** The destination of a new transfer when it is a household account. */
  private readonly householdDestinationId = computed(() => {
    const id = this.isNewTransfer() ? this.destinationId() : '';
    return id && this.finance.allAccounts().some((account) => account.id === id && account.household) ? id : '';
  });
  /** «Aportación al hogar» of a new transfer into a household account: on unless the user unticks it. */
  protected readonly newContribution = signal(true);
  /**
   * Who a new transfer into a household account would be a contribution from: the owner of the
   * source account when they are a member (as HouseholdContribution.suggested_contributor).
   */
  protected readonly newContributor = computed(() => {
    if (!this.isNewTransfer()) return null;
    const home = this.destinationHousehold();
    if (!home || home.account_id !== this.destinationId()) return null;
    const source = this.finance.allAccounts().find((account) => account.id === this.accountId());
    if (!source || source.household || !source.owner) return null;
    return home.members.find((member) => member.user_id === source.owner!.id) ?? null;
  });
  /** A contribution is named by Relay and has no category or tags: those fields are read-only. */
  protected readonly contributionLocked = computed(() => !!this.newContributor() && this.newContribution());
  /** The name Relay will give the contribution («Aportación · Daniel», HouseholdContribution.name_for). */
  protected readonly contributionName = computed(() => {
    const member = this.newContributor();
    return member ? contributionName(member, this.session.user()) : '';
  });
  protected readonly advancedOpen = storedSignal('drawer-advanced', false);
  /** Fields the list does not carry (get_transaction), for "Más opciones". */
  protected readonly options = signal<TransactionOptions | null>(null);
  protected readonly household = signal<HouseholdInfo | null>(null);
  protected readonly contribution = signal<HouseholdContributionState | null>(null);
  protected readonly contributionMembers = signal<{ user_id: string; name: string }[]>([]);
  /** Ticked without a known contributor: the member picker shows until one is chosen. */
  protected readonly pickingContributor = signal(false);
  protected readonly splitIds = computed(() => new Set(this.options()?.household_user_ids ?? []));
  protected readonly forecastOptions = FORECAST_OPTIONS;
  /** Native dialog open over the drawer (what classic linked to). */
  protected readonly action = signal<'schedule' | 'split' | 'match' | 'trade' | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly confirmUnsplit = signal(false);
  private readonly api = inject(Api);
  private optionsRequest = 0;
  protected readonly selectedMerchant = computed(
    () => this.tx.merchants().find((merchant) => merchant.id === this.merchantId()) ?? this.current()?.merchant ?? null,
  );
  /** Trades are recorded on Investment accounts only (convert_transaction_to_trade). */
  protected readonly isInvestment = computed(() => this.current()?.account.account_type === 'investment');
  /** Owner or full control of the movement's account (deleting attachments). */
  protected readonly accountWritable = computed(() => {
    const id = this.current()?.account.id;
    return !!this.finance.allAccounts().find((account) => account.id === id)?.capabilities.write;
  });
  /** Which of the movement's extra actions apply (classic links, now native dialogs). */
  protected readonly actions = computed(() => {
    const current = this.current();
    if (!current || current.transfer || current.native_operation) return null;
    if (current.locked_by === 'loan_contract' || current.locked_by === 'scheduled') return null;
    const splitParent = isSplitParent(current);
    const plain = !splitParent && !current.excluded;
    const available = {
      schedule: !splitParent,
      split: plain,
      unsplit: splitParent,
      match: plain,
      trade: plain && this.isInvestment(),
    };
    return Object.values(available).some(Boolean) ? available : null;
  });
  protected readonly optionsSummary = computed(() => {
    const extra = this.options();
    if (!extra) return '';
    const parts = [
      extra.shared_expense && this.sharedExpenses() ? 'Compartido' : null,
      extra.forecast_behavior !== 'normal' ? FORECAST_OPTIONS.find((item) => item.value === extra.forecast_behavior)?.short : null,
      extra.excluded ? 'Excluida' : null,
      extra.import_protected ? 'Protegida' : null,
      extra.household_adjustment ? 'Ajuste' : null,
    ].filter(Boolean);
    return parts.join(' · ');
  });
  /** The latest saved version of the transaction shown. */
  protected readonly current = signal<Transaction | null>(null);

  protected readonly editable = computed<EditableField[]>(() =>
    this.current()
      ? this.current()!.editable_fields
      : ['name', 'amount', 'date', 'category_id', 'merchant_id', 'tag_ids', 'notes'],
  );
  protected readonly canDelete = computed(() => this.current()?.deletable ?? this.editable().includes('name'));
  /** The fixed classification shown instead of a category: a portfolio operation, loan interest or a contribution. */
  protected readonly fixedOperation = computed(() => {
    const current = this.current();
    if (!current) return this.contributionLocked() ? ('household_contribution' as const) : null;
    return operationOf(current);
  });
  /** «Ajuste» and «Reparto del hogar»: never on a loan's contract movement. */
  protected readonly householdEditable = computed(() => this.current()?.locked_by !== 'loan_contract');
  /** Whether «Más opciones» has anything to show for this movement. */
  protected readonly hasOptions = computed(
    () =>
      (['shared_expense', 'forecast_behavior', 'excluded', 'import_protected'] as const).some((field) => this.can(field)) ||
      !!this.contribution() ||
      (this.householdEditable() && !!this.household()) ||
      !!this.actions(),
  );
  protected readonly selectedCategory = computed(
    () => this.tx.categories().find((category) => category.id === this.categoryId()) ?? null,
  );
  protected readonly selectedTags = computed(() => this.tx.tags().filter((tag) => this.tagIds().has(tag.id)));
  protected readonly availableTags = computed(() => this.tx.tags().filter((tag) => !this.tagIds().has(tag.id)));
  protected readonly writableAccounts = computed(() =>
    this.finance.allAccounts().filter((account) => account.capabilities.write && account.status !== 'disabled'),
  );
  protected readonly currency = computed(
    () =>
      this.current()?.currency ??
      this.finance.allAccounts().find((account) => account.id === this.accountId())?.currency ??
      '',
  );
  protected readonly tone = computed(() => {
    const current = this.current();
    if (!current) return '#737373';
    if (current.transfer) return TRANSFER_TONE;
    if (current.native_operation === 'valuation') return valuationLook(current.signed_amount_cents).tone;
    return this.selectedCategory()?.color || current.category?.color || '#737373';
  });
  protected readonly transferKind = computed(
    () => TRANSFER_KIND_LABELS[this.current()?.kind ?? ''] ?? 'Transferencia',
  );

  /** Origin and destination of a transfer, whichever side this entry is. */
  protected readonly transfer = computed(() => {
    const current = this.current();
    if (!current?.transfer) return null;
    const own = this.account(current.account);
    const other = current.transfer.other_account ? this.account(current.transfer.other_account) : null;
    const outflow = current.signed_amount_cents < 0;
    const received =
      current.transfer.currency && current.transfer.currency !== current.currency
        ? `${current.transfer.amount} ${current.transfer.currency}`
        : null;
    return { from: outflow ? own : other, to: outflow ? other : own, received };
  });

  /**
   * The amount of a done transfer changes on both legs (update_transfer): between two accounts the user
   * may write to, in one currency, unless a loan's contract, Agenda or a portfolio operation manages it.
   */
  protected readonly transferAmountEditable = computed(() => {
    const current = this.current();
    const route = this.transfer();
    if (!current || !route?.from || !route.to || route.received) return false;
    if (current.native_operation || current.locked_by === 'loan_contract' || current.locked_by === 'scheduled') return false;
    const accounts = this.finance.allAccounts();
    return [route.from.id, route.to.id].every((id) => !!accounts.find((account) => account.id === id)?.capabilities.write);
  });

  constructor() {
    void this.tx.loadReferences().catch((err: unknown) => this.error.set(errorMessage(err)));
    afterNextRender(() => this.dialog().nativeElement.showModal());
    // Reset the form whenever another transaction is shown in the open drawer.
    effect(() => {
      const transaction = this.transaction();
      untracked(() => this.reset(transaction));
    });
    effect(() => {
      const accounts = this.writableAccounts();
      if (this.transaction() || untracked(this.accountId) || !accounts.length) return;
      const preferred = this.defaultAccountId();
      this.accountId.set(accounts.some((account) => account.id === preferred) ? preferred! : accounts[0].id);
    });
    // The form's starting mode and destination, once the source account is known.
    let preset = false;
    effect(() => {
      const source = this.accountId();
      if (preset || this.transaction() || !source) return;
      preset = true;
      untracked(() => {
        const mode = this.initialMode();
        if (mode === 'expense') return;
        const destination = this.defaultDestinationId();
        if (destination && source === destination) {
          this.accountId.set(this.writableAccounts().find((account) => account.id !== destination)?.id ?? source);
        }
        this.setMode(mode);
        if (destination && this.destinationAccounts().some((account) => account.id === destination)) this.destinationId.set(destination);
      });
    });
    // A new transfer into a household account: load its members to tell whether it is a contribution.
    effect(() => {
      const id = this.householdDestinationId();
      untracked(() => {
        this.newContribution.set(true);
        if (!id) {
          this.destinationHousehold.set(null);
          return;
        }
        if (this.destinationHousehold()?.account_id === id) return;
        void this.api
          .action<HouseholdInfo>('get_household', { account_id: id })
          .then((home) => {
            if (this.destinationId() === id) this.destinationHousehold.set(home);
          })
          .catch(() => undefined);
      });
    });
  }

  protected can(field: EditableField): boolean {
    if (this.contributionLocked() && (field === 'name' || field === 'category_id' || field === 'tag_ids')) return false;
    // Ajustes · Gastos compartidos off: the mark stays, the option is not offered.
    if (field === 'shared_expense' && !this.sharedExpenses()) return false;
    return this.editable().includes(field);
  }

  protected signed(transaction: Transaction): string {
    return formatMoney(transaction.signed_amount_cents, transaction.currency, { sign: true });
  }

  protected absolute(transaction: Transaction): string {
    return formatMoney(Math.abs(transaction.signed_amount_cents), transaction.currency);
  }

  protected dateLabel(value: string): string {
    const [year, month, day] = value.split('-').map(Number);
    return longDate.format(new Date(year, month - 1, day));
  }

  protected setNature(nature: 'income' | 'expense'): void {
    if (this.nature() === nature) return;
    this.nature.set(nature);
    void this.commit('amount');
  }

  protected toggleTag(id: string): void {
    this.tagIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    void this.commit('tag_ids');
  }

  /** Saves one field of an existing transaction right after it changes. */
  protected async commit(field: EditableField): Promise<void> {
    const current = this.current();
    if (!current) return;
    let changes: TransactionChanges;
    try {
      changes = this.changesFor(field, current);
    } catch (err) {
      this.error.set(errorMessage(err));
      return;
    }
    if (!Object.keys(changes).length) return;
    await this.run(async () => {
      const updated = await this.tx.update(current.id, changes);
      this.current.set(updated);
      this.changed.emit({ kind: 'saved', transaction: updated });
      this.saved.set(true);
    });
  }

  /** Saves a done transfer's new amount on both legs. */
  protected async commitTransferAmount(): Promise<void> {
    const current = this.current();
    if (!current?.transfer || !this.transferAmountEditable()) return;
    let amount: string;
    try {
      amount = normalizeAmount(this.amount);
      if (!(Number(amount) > 0)) throw new Error('Escribe un importe mayor que cero');
    } catch (err) {
      this.error.set(errorMessage(err));
      return;
    }
    if (Math.round(Number(amount) * minorUnits(current.currency)) === current.amount_cents) return;
    await this.run(async () => {
      await this.api.write('update_transfer', { transfer_id: current.transfer!.id, amount });
      await this.refreshCurrent(current.id);
      void this.finance.refresh();
    });
  }

  protected setMode(mode: 'expense' | 'income' | 'transfer'): void {
    this.newMode.set(mode);
    if (mode !== 'transfer') this.nature.set(mode);
    if (mode === 'transfer' && !this.destinationAccounts().some((account) => account.id === this.destinationId())) {
      this.destinationId.set(this.destinationAccounts()[0]?.id ?? '');
    }
  }

  protected swapAccounts(): void {
    const from = this.accountId();
    const to = this.destinationId();
    if (!to) return;
    this.accountId.set(to);
    this.destinationId.set(from);
  }

  /** A transfer between two of your accounts (create_transfer), with optional notes afterwards. */
  private async createTransfer(): Promise<void> {
    const from = this.writableAccounts().find((item) => item.id === this.accountId());
    const to = this.finance.allAccounts().find((item) => item.id === this.destinationId());
    if (!from || !to) throw new Error('Elige la cuenta de origen y la de destino');
    if (from.id === to.id) throw new Error('El origen y el destino deben ser cuentas distintas');
    const amount = normalizeAmount(this.amount);
    if (!(Number(amount) > 0)) throw new Error('Escribe un importe mayor que cero');
    // A contribution takes its name from Relay and has no category or tags.
    const contribution = this.contributionLocked();
    const transfer = await this.api.write<{ id: string }>('create_transfer', {
      source_account_id: from.id,
      destination_account_id: to.id,
      date: this.date,
      amount,
      name: contribution ? undefined : this.name.trim() || undefined,
      exchange_rate: this.crossCurrency() && this.exchangeRate.trim() ? normalizeAmount(this.exchangeRate) : undefined,
      category_id: contribution ? undefined : this.categoryId() || undefined,
      tag_ids: !contribution && this.tagIds().size ? [...this.tagIds()] : undefined,
      household_contribution: this.newContributor() && !contribution ? false : undefined,
    });
    if (this.notes.trim() && transfer?.id) {
      await this.api.write('update_transfer', { transfer_id: transfer.id, notes: this.notes.trim() });
    }
    this.tx.revision.update((value) => value + 1);
  }

  protected async create(): Promise<void> {
    if (this.isNewTransfer()) {
      await this.run(async () => {
        await this.createTransfer();
        this.changed.emit({ kind: 'created', transaction: null });
        this.close();
      });
      return;
    }
    await this.run(async () => {
      const account = this.writableAccounts().find((item) => item.id === this.accountId());
      if (!account) throw new Error('Elige una cuenta');
      if (!this.name.trim()) throw new Error('Escribe una descripción');
      const created = await this.tx.create({
        account_id: account.id,
        currency: account.currency,
        name: this.name.trim(),
        date: this.date,
        amount: normalizeAmount(this.amount),
        nature: this.nature(),
        notes: this.notes.trim() || null,
        category_id: this.categoryId() || null,
        merchant_id: this.merchantId() || null,
        tag_ids: [...this.tagIds()],
      });
      this.changed.emit({ kind: 'created', transaction: created });
      this.close();
    });
  }

  protected async remove(): Promise<void> {
    const current = this.current();
    if (!current) return;
    if (!this.confirmDelete()) {
      this.confirmDelete.set(true);
      return;
    }
    await this.run(async () => {
      await this.tx.remove(current.id);
      this.changed.emit({ kind: 'deleted', id: current.id });
      this.close();
    });
  }

  protected close(): void {
    const dialog = this.dialog().nativeElement;
    dialog.classList.add('closing');
    setTimeout(() => {
      dialog.close();
      this.closed.emit();
    }, 120);
  }

  protected onCancel(event: Event): void {
    event.preventDefault();
    if (this.pickingCategory() || this.addingTag() || this.pickingMerchant()) {
      this.pickingCategory.set(false);
      this.addingTag.set(false);
      this.pickingMerchant.set(false);
      return;
    }
    this.close();
  }

  /** Backdrop click closes, unless the press started inside the panel (text selection). */
  protected onBackdrop(event: MouseEvent): void {
    const dialog = this.dialog().nativeElement;
    if (event.target === dialog && this.pressStart === dialog) this.close();
  }

  protected toggleAdvanced(): void {
    this.advancedOpen.set(!this.advancedOpen());
  }

  /** Saves one of "Más opciones" with update_transaction, then reloads the row. */
  protected async setOption(changes: Partial<Omit<TransactionOptions, 'id' | 'household_user_ids'>>): Promise<void> {
    const current = this.current();
    const extra = this.options();
    if (!current || !extra) return;
    await this.run(async () => {
      await this.api.write('update_transaction', { transaction_id: current.id, ...changes });
      this.options.set({ ...extra, ...changes });
      await this.refreshCurrent(current.id);
    });
  }

  /** Why part of the movement cannot change (Transaction::EditPolicy). */
  protected lockHint(transaction: Transaction): string | null {
    switch (transaction.locked_by) {
      case 'loan_contract':
        return transaction.kind === 'loan_interest'
          ? 'Intereses que calcula el préstamo: solo admiten notas y etiquetas.'
          : 'Movimiento del contrato del préstamo: lo gestiona el préstamo y solo admite notas y etiquetas.';
      case 'scheduled':
        return 'Confirmado desde la Agenda: el nombre, el importe y la fecha son los del pago programado. Se deshace desde la Agenda.';
      case 'household_contribution':
        return 'Aportación al hogar: Relay le pone el nombre y no lleva categoría.';
      default:
        return null;
    }
  }

  protected contributorName(id: string | null): string | null {
    return this.contributionMembers().find((member) => member.user_id === id)?.name ?? null;
  }

  /** Ticks or unticks «Aportación al hogar». Unticked, Relay will not record it again on its own. */
  protected async setContribution(on: boolean): Promise<void> {
    const state = this.contribution();
    const current = this.current();
    if (!state || !current) return;
    if (on) {
      const contributor = state.contributor_id ?? state.suggested_contributor_id;
      if (contributor) await this.recordContribution(contributor);
      else this.pickingContributor.set(true);
      return;
    }
    this.pickingContributor.set(false);
    if (!state.contribution) return;
    await this.run(async () => {
      await this.api.write('delete_household_contribution', { transaction_id: state.inflow_transaction_id });
      this.contribution.set({ ...state, contribution: false, contributor_id: null, declined: true });
      await this.refreshCurrent(current.id);
    });
  }

  protected async recordContribution(contributorId: string): Promise<void> {
    const state = this.contribution();
    const current = this.current();
    if (!state || !current || !contributorId) return;
    await this.run(async () => {
      await this.api.write('record_household_contribution', {
        transaction_id: state.inflow_transaction_id,
        contributor_id: contributorId,
        purpose: state.purpose ?? 'common',
      });
      this.contribution.set({ ...state, contribution: true, contributor_id: contributorId, declined: false });
      this.pickingContributor.set(false);
      await this.refreshCurrent(current.id);
    });
  }

  protected async toggleSplit(userId: string): Promise<void> {
    const current = this.current();
    const extra = this.options();
    if (!current || !extra) return;
    const ids = new Set(extra.household_user_ids ?? []);
    if (ids.has(userId)) ids.delete(userId);
    else ids.add(userId);
    await this.run(async () => {
      await this.api.write('set_transaction_household_split', { transaction_id: current.id, user_ids: [...ids] });
      this.options.set({ ...extra, household_user_ids: [...ids] });
      this.tx.revision.update((value) => value + 1);
      this.saved.set(true);
    });
  }

  /** Portfolio value and date of a managed valuation being re-anchored (classic investment_values/show). */
  protected portfolioValue = '';
  protected portfolioDate = '';
  /** Owners and full-control users update a managed portfolio's value. */
  protected canRevalue(): boolean {
    const id = this.current()?.account.id;
    return !!this.finance.allAccounts().find((account) => account.id === id)?.capabilities.write;
  }

  protected valuationLabel(tx: Transaction): string {
    return `${valuationLook(tx.signed_amount_cents).label} · ${this.signed(tx)}`;
  }

  protected money(value: string, currency: string): string {
    return formatMoney(Math.round(Number(value) * minorUnits(currency)), currency);
  }

  /** Records a new total value for this valuation; Relay recomputes the change it represents. */
  protected async revalue(tx: Transaction): Promise<void> {
    await this.run(async () => {
      const detail = await this.api.action<TransactionDetail>('get_transaction', { transaction_id: tx.id });
      await this.api.write('update_managed_portfolio_value', {
        account_id: tx.account.id,
        entry_id: detail.id,
        amount: normalizeAmount(this.portfolioValue),
        date: this.portfolioDate,
      });
      await this.refreshCurrent(tx.id);
      this.portfolioFields(this.current());
      void this.finance.refresh();
    });
  }

  private portfolioFields(transaction: Transaction | null): void {
    const target = transaction?.investment_value_target;
    this.portfolioValue = target && transaction ? toDecimal(Math.round(Number(target) * minorUnits(transaction.currency)), transaction.currency) : '';
    this.portfolioDate = transaction?.date ?? '';
  }

  private async refreshCurrent(id: string): Promise<void> {
    const updated = await this.tx.get(id);
    this.tx.revision.update((value) => value + 1);
    this.current.set(updated);
    this.changed.emit({ kind: 'saved', transaction: updated });
    this.saved.set(true);
  }

  private async loadOptions(transaction: Transaction | null): Promise<void> {
    const request = ++this.optionsRequest;
    this.options.set(null);
    this.household.set(null);
    this.contribution.set(null);
    this.contributionMembers.set([]);
    this.pickingContributor.set(false);
    if (!transaction || !transaction.editable_fields.length) return;
    try {
      const detail = await this.api.action<TransactionDetail>('get_transaction', { transaction_id: transaction.id });
      if (request !== this.optionsRequest) return;
      this.options.set({
        id: detail.id,
        excluded: detail.excluded,
        import_protected: detail.import_protected,
        shared_expense: detail.transaction.shared_expense,
        forecast_behavior: detail.transaction.forecast_behavior ?? 'normal',
        household_adjustment: detail.transaction.household_adjustment,
        household_user_ids: detail.transaction.household_user_ids,
      });
      if (detail.household) {
        this.contribution.set(detail.household);
        void this.api
          .action<HouseholdInfo>('get_household', { account_id: detail.household.account_id })
          .then((home) => {
            if (request === this.optionsRequest) this.contributionMembers.set(home.members);
          })
          .catch(() => undefined);
      }
      const account = this.finance.allAccounts().find((item) => item.id === transaction.account.id);
      if (account?.household) {
        const household = await this.api.action<HouseholdInfo>('get_household', { account_id: account.id });
        if (request === this.optionsRequest) this.household.set(household);
      }
    } catch {
      /* the extra options stay hidden; the main fields still work */
    }
  }

  private account(ref: { id: string; name: string; account_type: string }): AccountLike {
    const known = this.finance.allAccounts().find((account) => account.id === ref.id);
    return known ?? { id: ref.id, name: ref.name, account_type: ref.account_type, logo_url: null };
  }

  /** After a split, match or trade: the list reloads; a split hides this movement, so the drawer closes. */
  protected async afterAction(transaction: Transaction, message: string, close = false): Promise<void> {
    this.changed.emit({ kind: 'reshaped' });
    if (close) {
      this.close();
      return;
    }
    this.notice.set(message);
    await this.run(() => this.refreshCurrent(transaction.id));
    void this.finance.refresh();
  }

  /** Brings back the original movement and removes its parts (unsplit_transaction). */
  protected async unsplit(): Promise<void> {
    const current = this.current();
    if (!current) return;
    if (!this.confirmUnsplit()) {
      this.confirmUnsplit.set(true);
      return;
    }
    this.confirmUnsplit.set(false);
    await this.run(async () => {
      await this.tx.unsplit(current.id);
      this.changed.emit({ kind: 'reshaped' });
      await this.refreshCurrent(current.id);
      this.notice.set('División deshecha');
      void this.finance.refresh();
    });
  }

  private reset(transaction: Transaction | null): void {
    this.current.set(transaction);
    this.error.set(null);
    this.notice.set(null);
    this.action.set(null);
    this.confirmUnsplit.set(false);
    this.saved.set(false);
    this.confirmDelete.set(false);
    this.pickingCategory.set(false);
    this.addingTag.set(false);
    this.pickingMerchant.set(false);
    void this.loadOptions(transaction);
    if (!transaction) return;
    this.name = transaction.name;
    this.amount = toDecimal(transaction.amount_cents, transaction.currency);
    this.nature.set(transaction.classification === 'income' ? 'income' : 'expense');
    this.date = transaction.date;
    this.notes = transaction.notes ?? '';
    this.categoryId.set(transaction.category?.id ?? '');
    this.merchantId.set(transaction.merchant?.id ?? '');
    this.portfolioFields(transaction);
    this.tagIds.set(new Set(transaction.tags.map((tag) => tag.id)));
  }

  private changesFor(field: EditableField, current: Transaction): TransactionChanges {
    switch (field) {
      case 'name':
        return this.name.trim() && this.name.trim() !== current.name ? { name: this.name.trim() } : {};
      case 'date':
        return this.date && this.date !== current.date ? { date: this.date } : {};
      case 'amount': {
        const amount = normalizeAmount(this.amount);
        const original = current.classification === 'income' ? 'income' : 'expense';
        const same = amount === toDecimal(current.amount_cents, current.currency) && this.nature() === original;
        return same ? {} : { amount, nature: this.nature() };
      }
      case 'notes':
        return this.notes.trim() !== (current.notes ?? '') ? { notes: this.notes.trim() } : {};
      case 'category_id':
        return this.categoryId() !== (current.category?.id ?? '') ? { category_id: this.categoryId() || null } : {};
      case 'merchant_id':
        return this.merchantId() !== (current.merchant?.id ?? '') ? { merchant_id: this.merchantId() || null } : {};
      case 'tag_ids': {
        const before = current.tags.map((tag) => tag.id).sort().join();
        const after = [...this.tagIds()].sort();
        return after.join() === before ? {} : { tag_ids: after };
      }
      default:
        return {};
    }
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.saving.set(true);
    this.saved.set(false);
    this.error.set(null);
    try {
      await action();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
