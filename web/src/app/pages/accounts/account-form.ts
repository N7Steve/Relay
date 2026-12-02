import { Component, type OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Finance } from '../../core/finance';
import { isoDate } from '../../core/format';
import { SettingsApi } from '../../core/settings';
import { AccountLogo } from '../../shared/account-logo';
import { Icon } from '../../shared/icon';
import { SettingsAdminApi } from '../settings/admin-api';
import { CatalogDialog } from '../settings/catalog-dialog';
import { Feedback } from '../settings/shared';
import { Callout } from '../settings/ui';
import { type AccountableType, AccountsApi, type AccountWithDetails } from './api';
import {
  ACCOUNT_TYPES,
  AREA_UNITS,
  type AccountDraft,
  CRYPTO_TAX_TREATMENTS,
  FINANCIAL_TREATMENTS,
  INVESTMENT_TAX_TREATMENTS,
  MILEAGE_UNITS,
  TRACKING_MODES,
  accountPayload,
  draftFrom,
  emptyDraft,
  subtypeOptions,
} from './options';

const BALANCE_LABELS: Record<string, string> = {
  Depository: 'Saldo actual',
  Investment: 'Valor total',
  Crypto: 'Valor actual',
  Property: 'Valor de mercado estimado',
  Vehicle: 'Valor estimado',
  OtherAsset: 'Valor actual',
  CreditCard: 'Saldo dispuesto (deuda)',
  Loan: 'Deuda pendiente',
  OtherLiability: 'Deuda actual',
};

/**
 * Create or edit an account with its type-specific fields (classic
 * accounts/_form and the depository, credit card, investment, crypto,
 * property and vehicle forms). Without `account` it creates; `type` skips
 * the type picker.
 */
@Component({
  selector: 'relay-account-form',
  imports: [FormsModule, Icon, AccountLogo, CatalogDialog, Callout],
  styles: `
    .types { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; }
    .type { display: flex; align-items: flex-start; gap: 10px; padding: 12px; border: 0; border-radius: 12px; text-align: left; font: inherit;
      color: var(--text-primary); background-color: var(--color-container); box-shadow: var(--shadow-border-xs); cursor: pointer; }
    .type:hover { box-shadow: var(--shadow-border-sm); }
    .type-icon { display: grid; place-items: center; flex-shrink: 0; width: 34px; height: 34px; border-radius: 10px; font-size: 17px;
      color: var(--tone); background-color: color-mix(in oklab, var(--tone) 13%, transparent); }
    .type strong { display: block; font-size: 14px; font-weight: var(--font-weight-medium); }
    .type small { font-size: 12px; color: var(--text-secondary); }
    .group-label { font-size: 12px; font-weight: var(--font-weight-medium); text-transform: uppercase; color: var(--text-secondary); }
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
    .logo-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .file-input { position: absolute; width: 1px; height: 1px; opacity: 0; }
    .back { margin-right: auto; }
  `,
  template: `
    <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="title()" [icon]="typeInfo()?.icon ?? 'wallet'" tone="var(--color-blue-500)" (closed)="closed.emit()">
      @if (feedback.error(); as message) {
        <relay-callout kind="danger">{{ message }}</relay-callout>
      }
      @if (loading()) {
        <p class="skeleton skeleton-row">&nbsp;</p>
        <p class="skeleton chart-skeleton">&nbsp;</p>
      } @else if (!draft()) {
        <p class="hint">Elige qué quieres registrar. Para conectar un banco usa Ajustes › Conexiones y sistema.</p>
        <p class="group-label">Activos</p>
        <div class="types">
          @for (option of assetTypes; track option.value) {
            <button type="button" class="type" [style.--tone]="'var(--color-blue-500)'" (click)="pick(option.value)">
              <span class="type-icon"><relay-icon [name]="option.icon" /></span>
              <span><strong>{{ option.label }}</strong><small>{{ option.hint }}</small></span>
            </button>
          }
        </div>
        <p class="group-label">Deudas</p>
        <div class="types">
          @for (option of liabilityTypes; track option.value) {
            <button type="button" class="type" [style.--tone]="'var(--color-red-500)'" (click)="pick(option.value)">
              <span class="type-icon"><relay-icon [name]="option.icon" /></span>
              <span><strong>{{ option.label }}</strong><small>{{ option.hint }}</small></span>
            </button>
          }
        </div>
      } @else {
        @let d = draft()!;
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="pencil-line" />{{ typeInfo()?.label }}</h3>
          <div class="grid">
            <label class="form-field wide">
              <span class="form-field__label">Nombre</span>
              <input class="form-field__input" name="name" required [placeholder]="namePlaceholder()" [(ngModel)]="d.name" />
            </label>
            @if (subtypes().length) {
              <label class="form-field wide">
                <span class="form-field__label">{{ d.type === 'Property' ? 'Tipo de inmueble' : 'Tipo de cuenta' }}</span>
                <select class="form-field__input" name="subtype" [(ngModel)]="d.subtype">
                  <option value="">Sin especificar</option>
                  @for (option of subtypes(); track option.value) {
                    <option [value]="option.value">{{ option.label }}</option>
                  }
                </select>
              </label>
            }
            @if (balanceEditable()) {
              <label class="form-field">
                <span class="form-field__label">{{ balanceLabel() }}</span>
                <input class="form-field__input" name="balance" inputmode="decimal" placeholder="0,00" [(ngModel)]="d.balance" />
              </label>
            }
            <label class="form-field">
              <span class="form-field__label">Moneda</span>
              <select class="form-field__input" name="currency" [(ngModel)]="d.currency">
                @for (code of currencyOptions(); track code) {
                  <option [value]="code">{{ code }}</option>
                }
              </select>
            </label>
            @if (!editing()) {
              <label class="form-field">
                <span class="form-field__label">Saldo inicial a fecha de</span>
                <input class="form-field__input" type="date" name="opening" [max]="today" [(ngModel)]="d.openingDate" />
              </label>
            }
          </div>
          @if (editing() && !balanceEditable()) {
            <p class="hint">{{ balanceLockedHint() }}</p>
          } @else if (editing()) {
            <p class="hint">Cambiar el saldo registra una actualización de saldo con fecha de hoy.</p>
          }
        </section>

        @switch (d.type) {
          @case ('Investment') {
            <section class="txd-card">
              <h3 class="txd-card-title"><relay-icon name="chart-line" />Inversión</h3>
              <div class="grid">
                <label class="form-field">
                  <span class="form-field__label">Tratamiento fiscal</span>
                  <select class="form-field__input" name="tax" [(ngModel)]="d.taxTreatment">
                    @for (option of investmentTax; track option.value) {
                      <option [value]="option.value">{{ option.label }}</option>
                    }
                  </select>
                </label>
                <label class="form-field">
                  <span class="form-field__label">Seguimiento de la cartera</span>
                  <select class="form-field__input" name="tracking" [(ngModel)]="d.trackingMode">
                    <option value="">{{ editing() ? 'Conservar el actual' : 'Según el tipo' }}</option>
                    @for (option of trackingModes; track option.value) {
                      <option [value]="option.value">{{ option.label }}</option>
                    }
                  </select>
                </label>
              </div>
              <p class="hint">Cambiar el tipo o el seguimiento nunca borra operaciones, posiciones ni rentabilidad.</p>
            </section>
          }
          @case ('Crypto') {
            <section class="txd-card">
              <h3 class="txd-card-title"><relay-icon name="bitcoin" />Cripto</h3>
              <label class="form-field">
                <span class="form-field__label">Tratamiento fiscal</span>
                <select class="form-field__input" name="tax" [(ngModel)]="d.taxTreatment">
                  @for (option of cryptoTax; track option.value) {
                    <option [value]="option.value">{{ option.label }}</option>
                  }
                </select>
              </label>
              <p class="hint">Solo los exchanges admiten operaciones; los monederos se actualizan con su saldo.</p>
            </section>
          }
          @case ('CreditCard') {
            <section class="txd-card">
              <h3 class="txd-card-title"><relay-icon name="credit-card" />Tarjeta</h3>
              <div class="grid">
                <label class="form-field">
                  <span class="form-field__label">Crédito disponible</span>
                  <input class="form-field__input" name="available" inputmode="decimal" placeholder="10000" [(ngModel)]="d.availableCredit" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Pago mínimo</span>
                  <input class="form-field__input" name="minimum" inputmode="decimal" placeholder="100" [(ngModel)]="d.minimumPayment" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">TAE (%)</span>
                  <input class="form-field__input" name="apr" inputmode="decimal" placeholder="15,99" [(ngModel)]="d.apr" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Cuota anual</span>
                  <input class="form-field__input" name="fee" inputmode="decimal" placeholder="99" [(ngModel)]="d.annualFee" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Fecha de vencimiento</span>
                  <input class="form-field__input" type="date" name="expiration" [(ngModel)]="d.expirationDate" />
                </label>
              </div>
              @if (d.availableCreditBalance !== null) {
                <div class="switch-line">
                  <span><strong>El banco envía el crédito disponible como saldo</strong>
                    <small class="hint">Relay calcula la deuda restándolo del límite. Se vuelve a sincronizar al cambiarlo.</small></span>
                  <button type="button" class="switch" role="switch" aria-label="El banco envía el crédito disponible como saldo"
                    [attr.aria-checked]="d.availableCreditBalance" (click)="d.availableCreditBalance = !d.availableCreditBalance"></button>
                </div>
              }
            </section>
          }
          @case ('Vehicle') {
            <section class="txd-card">
              <h3 class="txd-card-title"><relay-icon name="car-front" />Vehículo</h3>
              <div class="grid">
                <label class="form-field">
                  <span class="form-field__label">Marca</span>
                  <input class="form-field__input" name="make" placeholder="Toyota" [(ngModel)]="d.make" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Modelo</span>
                  <input class="form-field__input" name="model" placeholder="Corolla" [(ngModel)]="d.model" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Año</span>
                  <input class="form-field__input" name="year" inputmode="numeric" placeholder="2024" [(ngModel)]="d.year" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Kilometraje</span>
                  <input class="form-field__input" name="mileage" inputmode="decimal" placeholder="15000" [(ngModel)]="d.mileageValue" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Unidad</span>
                  <select class="form-field__input" name="mileage-unit" [(ngModel)]="d.mileageUnit">
                    @for (option of mileageUnits; track option.value) {
                      <option [value]="option.value">{{ option.label }}</option>
                    }
                  </select>
                </label>
              </div>
            </section>
          }
          @case ('Property') {
            <section class="txd-card">
              <h3 class="txd-card-title"><relay-icon name="house" />Inmueble</h3>
              <div class="grid">
                <label class="form-field">
                  <span class="form-field__label">Año de construcción</span>
                  <input class="form-field__input" name="built" inputmode="numeric" placeholder="1990" [(ngModel)]="d.yearBuilt" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Superficie</span>
                  <input class="form-field__input" name="area" inputmode="decimal" placeholder="120" [(ngModel)]="d.areaValue" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Unidad de superficie</span>
                  <select class="form-field__input" name="area-unit" [(ngModel)]="d.areaUnit">
                    @for (option of areaUnits; track option.value) {
                      <option [value]="option.value">{{ option.label }}</option>
                    }
                  </select>
                </label>
              </div>
            </section>
            <section class="txd-card">
              <h3 class="txd-card-title"><relay-icon name="map-pin" />Dirección</h3>
              <div class="grid">
                <label class="form-field wide">
                  <span class="form-field__label">Dirección</span>
                  <input class="form-field__input" name="line1" placeholder="Calle Mayor 123" [(ngModel)]="d.address.line1" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Ciudad</span>
                  <input class="form-field__input" name="locality" placeholder="Madrid" [(ngModel)]="d.address.locality" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Provincia o región</span>
                  <input class="form-field__input" name="region" placeholder="Madrid" [(ngModel)]="d.address.region" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">Código postal</span>
                  <input class="form-field__input" name="postal" placeholder="28001" [(ngModel)]="d.address.postal_code" />
                </label>
                <label class="form-field">
                  <span class="form-field__label">País</span>
                  <input class="form-field__input" name="country" placeholder="ES" [(ngModel)]="d.address.country" />
                </label>
              </div>
            </section>
          }
          @case ('Loan') {
            @if (!editing()) {
              <relay-callout kind="info" icon="hand-coins">El contrato del préstamo (cuotas, tipo de interés, Euríbor) se configura después desde Préstamos.</relay-callout>
            }
          }
        }

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="chart-pie" />Finanzas</h3>
          <label class="form-field">
            <span class="form-field__label">Tratamiento financiero</span>
            <select class="form-field__input" name="treatment" [(ngModel)]="d.financialTreatment">
              @for (option of treatments(); track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </label>
          <p class="hint">{{ treatmentHint() }}</p>
          @if (editing()) {
            <div class="switch-line">
              <span><strong>Buscar traspasos automáticamente</strong>
                <small class="hint">{{ account()?.details?.transfer_matcher_enabled ? 'Empareja sus movimientos con los de tus otras cuentas.' : 'El emparejamiento automático está desactivado en esta instalación.' }}</small></span>
              <button type="button" class="switch" role="switch" aria-label="Buscar traspasos automáticamente" [attr.aria-checked]="d.transferMatcher"
                (click)="d.transferMatcher = !d.transferMatcher"></button>
            </div>
          }
        </section>

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="info" />Detalles adicionales</h3>
          <div class="grid">
            <label class="form-field">
              <span class="form-field__label">Entidad</span>
              <input class="form-field__input" name="institution" placeholder="Ej. Bankinter" [(ngModel)]="d.institutionName" />
            </label>
            <label class="form-field">
              <span class="form-field__label">Web de la entidad</span>
              <input class="form-field__input" name="domain" placeholder="bankinter.com" [(ngModel)]="d.institutionDomain" />
            </label>
            <label class="form-field wide">
              <span class="form-field__label">Notas</span>
              <textarea class="form-field__input" name="notes" rows="3" [(ngModel)]="d.notes"></textarea>
            </label>
          </div>
          @if (editing()) {
            <div class="switch-line">
              <span><strong>Logo propio</strong><small class="hint">{{ account()?.details?.custom_logo ? 'Usa la imagen que subiste.' : 'Se usa el logo de la entidad.' }}</small></span>
              <span class="logo-row">
                @if (account(); as current) {
                  <relay-account-logo [account]="current" />
                }
                <label class="button button--secondary button--small">
                  <relay-icon name="upload" />Subir imagen
                  <input class="file-input" type="file" accept="image/png,image/jpeg,image/webp" [disabled]="feedback.busy()" (change)="uploadLogo($event)" />
                </label>
                @if (account()?.details?.custom_logo) {
                  <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="removeLogo()">Quitar</button>
                }
              </span>
            </div>
            <div class="switch-line">
              <span><strong>Archivar</strong><small class="hint">La cuenta se oculta de las listas, pero conserva su historial.</small></span>
              <button type="button" class="switch" role="switch" aria-label="Archivar" [attr.aria-checked]="d.archived" (click)="d.archived = !d.archived"></button>
            </div>
          }
        </section>
      }

      @if (draft() && !account() && !presetType()) {
        <button dialog-actions type="button" class="button button--secondary back" (click)="draft.set(null)"><relay-icon name="arrow-left" />Tipo</button>
      }
      <button dialog-actions type="button" class="button button--secondary" (click)="closed.emit()">Cancelar</button>
      @if (draft(); as d) {
        <button dialog-actions type="button" class="button button--primary" [disabled]="feedback.busy() || !d.name.trim()" (click)="save()">
          <relay-icon name="check" />{{ editing() ? 'Guardar cambios' : 'Crear cuenta' }}
        </button>
      }
    </relay-catalog-dialog>
  `,
})
export class AccountFormDialog implements OnInit {
  private readonly api = inject(AccountsApi);
  private readonly finance = inject(Finance);
  private readonly admin = inject(SettingsAdminApi);
  private readonly settings = inject(SettingsApi);
  /** Account id to edit; empty to create one. */
  readonly accountId = input<string | null>(null);
  /** Type to create, skipping the picker. */
  readonly presetType = input<AccountableType | null>(null, { alias: 'type' });
  readonly saved = output<string>();
  readonly logoChanged = output<Pick<AccountWithDetails, 'id' | 'logo_url'>>();
  readonly closed = output<void>();
  protected readonly feedback = new Feedback();
  protected readonly today = isoDate(new Date());
  protected readonly assetTypes = ACCOUNT_TYPES.filter((option) => !option.liability);
  protected readonly liabilityTypes = ACCOUNT_TYPES.filter((option) => option.liability);
  protected readonly investmentTax = INVESTMENT_TAX_TREATMENTS;
  protected readonly cryptoTax = CRYPTO_TAX_TREATMENTS;
  protected readonly trackingModes = TRACKING_MODES;
  protected readonly areaUnits = AREA_UNITS;
  protected readonly mileageUnits = MILEAGE_UNITS;
  protected readonly account = signal<AccountWithDetails | null>(null);
  protected readonly draft = signal<AccountDraft | null>(null);
  protected readonly loading = signal(false);
  private readonly currencies = signal<string[]>([]);
  protected readonly editing = computed(() => this.account() !== null);
  protected readonly typeInfo = computed(() => ACCOUNT_TYPES.find((option) => option.value === this.draft()?.type));
  protected readonly title = computed(() => {
    const account = this.account();
    if (account) return `Editar ${account.name}`;
    return this.typeInfo() ? `Nueva cuenta · ${this.typeInfo()!.label}` : 'Nueva cuenta';
  });
  protected readonly subtypes = computed(() => {
    const draft = this.draft();
    return draft ? subtypeOptions(draft.type, draft.subtype, this.account()?.subtype_label) : [];
  });
  protected readonly balanceEditable = computed(() => {
    const details = this.account()?.details;
    return !details || (!details.linked && !details.contract_managed);
  });
  protected readonly currencyOptions = computed(() => {
    const current = this.draft()?.currency;
    const list = this.currencies();
    return current && !list.includes(current) ? [current, ...list] : list.length ? list : ['EUR'];
  });
  protected readonly treatments = computed(() =>
    this.account()?.details.mortgage_loan ? FINANCIAL_TREATMENTS.filter((option) => option.value !== 'outside_finances') : FINANCIAL_TREATMENTS,
  );

  constructor() {
    void this.settings
      .family()
      .then((family) => this.currencies.set([family.currency, ...(family.enabled_currencies ?? []).filter((code) => code !== family.currency)]))
      .catch(() => undefined);
  }

  ngOnInit(): void {
    void this.start();
  }

  protected balanceLabel(): string {
    return BALANCE_LABELS[this.draft()?.type ?? ''] ?? 'Saldo';
  }

  protected balanceLockedHint(): string {
    const details = this.account()?.details;
    if (details?.contract_managed) return 'El saldo lo calcula el contrato del préstamo; revísalo desde Préstamos.';
    return `El saldo llega de ${details?.provider_name ?? 'tu banco'} al sincronizar.`;
  }

  protected namePlaceholder(): string {
    const examples: Record<string, string> = { Property: 'Ej. Piso de la playa', Vehicle: 'Ej. Coche familiar', CreditCard: 'Ej. Visa oro', Loan: 'Ej. Hipoteca' };
    return examples[this.draft()?.type ?? ''] ?? 'Ej. Cuenta nómina';
  }

  protected treatmentHint(): string {
    const base = FINANCIAL_TREATMENTS.find((option) => option.value === this.draft()?.financialTreatment)?.hint ?? '';
    return this.account()?.details.mortgage_loan ? `${base} Las hipotecas no restan de tu patrimonio.` : base;
  }

  protected pick(type: AccountableType): void {
    const currency = this.currencies()[0] ?? 'EUR';
    this.draft.set(emptyDraft(type, currency, this.today));
  }

  protected async save(): Promise<void> {
    const draft = this.draft();
    if (!draft) return;
    let id = this.accountId();
    const ok = await this.feedback.run(null, async () => {
      const payload = accountPayload(draft, { editing: this.editing(), balanceEditable: this.balanceEditable() });
      if (id) await this.api.update(id, payload);
      else id = (await this.api.create(payload)).id;
    });
    if (ok && id) this.saved.emit(id);
  }

  protected async uploadLogo(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const id = this.accountId();
    if (!file || !id) return;
    await this.feedback.run(null, async () => {
      const token = await this.admin.upload(file);
      await this.setLogo(id, token);
    });
  }

  protected async removeLogo(): Promise<void> {
    const id = this.accountId();
    if (!id) return;
    await this.feedback.run(null, async () => {
      await this.setLogo(id, null);
    });
  }

  private async setLogo(id: string, token: string | null): Promise<void> {
    await this.api.setLogo(id, token);
    const account = await this.api.details(id);
    this.account.set(account);
    await this.finance.updateAccountLogo(account);
    this.logoChanged.emit(account);
  }

  private async start(): Promise<void> {
    const id = this.accountId();
    if (!id) {
      const type = this.presetType();
      if (type) this.pick(type);
      return;
    }
    this.loading.set(true);
    await this.feedback.run(null, async () => {
      const account = await this.api.details(id);
      this.account.set(account);
      this.draft.set(draftFrom(account));
    });
    this.loading.set(false);
  }
}
