import { Component, type ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import {
  COUNTRY_OPTIONS,
  CURRENCY_OPTIONS,
  DATE_FORMAT_OPTIONS,
  type FamilySettings,
  type Invitation,
  LOCALE_OPTIONS,
  type Member,
  type MemberRole,
  ROLE_LABELS,
  SettingsApi,
  timezoneOptions,
  withCurrent,
} from '../../core/settings';
import { Icon } from '../../shared/icon';
import { UserAvatar } from '../../shared/user-avatar';
import { Feedback, SECTION_STYLES, formatDay } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

const currencyNames = (() => {
  try {
    return new Intl.DisplayNames(['es'], { type: 'currency' });
  } catch {
    return null;
  }
})();

/** Every ISO currency the browser knows, with its Spanish name (classic Money::Currency.as_options). */
export function allCurrencies(): { code: string; name: string }[] {
  let codes: string[] = [];
  try {
    codes = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('currency') ?? [];
  } catch {
    codes = [];
  }
  if (!codes.length) codes = [...CURRENCY_OPTIONS];
  return codes.map((code) => ({ code, name: currencyNames?.of(code) ?? code }));
}


const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** A date written with the strftime directives Relay's date formats use (%d %m %Y %y %b %B %e). */
export function strftimeSample(format: string, date: Date): string {
  if (!format) return '—';
  const pad = (value: number) => String(value).padStart(2, '0');
  const tokens: Record<string, string> = {
    d: pad(date.getDate()),
    e: String(date.getDate()),
    m: pad(date.getMonth() + 1),
    Y: String(date.getFullYear()),
    y: String(date.getFullYear()).slice(-2),
    b: MONTHS[date.getMonth()].slice(0, 3),
    B: MONTHS[date.getMonth()],
  };
  return format.replace(/%-?([a-zA-Z])/g, (match, key: string) => tokens[key] ?? match);
}

type FamilyForm = Omit<FamilySettings, 'id' | 'enabled_currencies'>;

/** A pending invitation; the Relay web session also receives the path of its manual link. */
type PendingInvitation = Invitation & { accept_path?: string };

@Component({
  selector: 'relay-settings-family',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      fieldset.card { margin: 0; border: 0; min-width: 0; }
      fieldset.card:disabled { opacity: 1; }
      .form-stack { gap: 20px; }
      .summary { gap: 16px; padding: 20px; }
      .summary-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .summary-name { margin-right: 4px; font-size: 20px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; }
      .summary .kv > div { background-color: color-mix(in oklab, var(--color-container) 75%, transparent); box-shadow: var(--shadow-border-xs); }
      .kv dd small { margin-left: 4px; font-size: 12px; font-weight: 400; color: var(--text-secondary); }
      .sample { font-weight: var(--font-weight-semibold); color: var(--text-primary); font-variant-numeric: tabular-nums; }
      .inline-select { width: auto; min-width: 210px; max-width: 280px; padding: 7px 10px; font-size: 13.5px; }
      .inline-select.narrow { min-width: 90px; }
      .currency-summary { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 16px; padding: 14px; border-radius: 12px;
        background-color: var(--color-surface-inset); }
      .currency-summary > div { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
      .currency-summary small { color: var(--text-secondary); font-size: 13px; }
      .currency-base { padding-right: 16px; border-right: 1px solid var(--border-primary); }
      .currency-code { font-size: 26px; font-weight: var(--font-weight-semibold); letter-spacing: -0.02em; line-height: 1; color: var(--color-green-500); }
      .mini-label { font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-subdued); }
      .pills { display: flex; flex-wrap: wrap; gap: 6px; }
      .save-bar { position: sticky; bottom: 12px; z-index: 5; display: flex; align-items: center; gap: 8px; padding: 10px 12px 10px 16px; border-radius: 14px;
        background-color: color-mix(in oklab, var(--color-container) 92%, transparent); backdrop-filter: blur(8px); box-shadow: var(--shadow-lg); }
      .save-state { display: flex; align-items: center; gap: 8px; flex: 1; font-size: 13px; color: var(--text-secondary); }
      .save-state relay-icon { color: var(--color-green-500); }
      .save-bar--dirty { box-shadow: var(--shadow-lg), inset 0 0 0 1px color-mix(in oklab, var(--color-orange-500) 45%, transparent); }
      .save-bar--dirty .save-state { color: var(--text-primary); font-weight: var(--font-weight-medium); }
      .save-bar--dirty .save-state relay-icon { color: var(--color-orange-500); }
      @media (max-width: 640px) {
        .currency-summary { grid-template-columns: minmax(0, 1fr); }
        .currency-base { padding-right: 0; border-right: 0; }
        .inline-select { min-width: 0; width: 100%; max-width: none; }
        .save-state { flex-basis: 100%; }
      }
      .currency-dialog { width: min(520px, calc(100vw - 32px)); padding: 0; border: 0; border-radius: 16px; color: var(--text-primary);
        background-color: var(--color-container); box-shadow: var(--shadow-xl); }
      .currency-dialog::backdrop { background-color: var(--bg-overlay); }
      .currency-body { display: flex; flex-direction: column; gap: 12px; padding: 20px; }
      .currency-tools { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
      .currency-tools .tag-soft { margin-left: auto; }
      .currency-list { max-height: 340px; overflow-y: auto; border: 1px solid var(--border-secondary); border-radius: 12px; }
      .currency-row { display: grid; grid-template-columns: auto 52px minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 9px 12px;
        border-top: 1px solid var(--border-primary); font-size: 14px; cursor: pointer; }
      .currency-row:first-child { border-top: 0; }
      .currency-row:hover { background-color: var(--color-surface-hover); }
      .currency-row.base { cursor: default; background-color: var(--color-surface-inset); }
      .currency-row .muted { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    `,
  ],
  template: `
    <relay-settings-head icon="house" tone="orange" title="Hogar" subtitle="Datos comunes a todos los miembros: identidad, región, monedas y mes contable." />
    @if (!ready()) {
      <relay-settings-skeleton shape="hero label form:2 label form:3 card:2 label card:1" />
    }
    @if (!admin()) {
      <relay-callout kind="info" icon="lock">Solo un administrador del hogar puede cambiar estos ajustes.</relay-callout>
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    @if (form(); as data) {
      <section class="card card--hero tone-orange summary">
        <div class="summary-title">
          <span class="summary-name">{{ original()?.name || 'Tu hogar' }}</span>
          <span class="tag-soft tone-orange">{{ data.moniker === 'Group' ? 'Grupo' : 'Familia' }}</span>
          <span class="tag-soft" [class.tone-green]="data.default_account_sharing === 'shared'" [class.tone-gray]="data.default_account_sharing !== 'shared'">
            Cuentas nuevas {{ data.default_account_sharing === 'shared' ? 'compartidas' : 'privadas' }}
          </span>
        </div>
        <dl class="kv">
          <div><dt>Moneda</dt><dd>{{ original()?.currency }} <small>{{ currencyName(original()?.currency ?? '') }}</small></dd></div>
          <div><dt>Hoy se ve así</dt><dd>{{ dateSample(original()?.date_format ?? '') }}</dd></div>
          <div><dt>Zona horaria</dt><dd>{{ original()?.timezone || '—' }}</dd></div>
          <div><dt>Mes contable</dt><dd>Día {{ original()?.month_start_day }} <small>{{ (original()?.month_start_day ?? 1) > 1 ? 'al ' + ((original()?.month_start_day ?? 1) - 1) : 'a fin de mes' }}</small></dd></div>
        </dl>
      </section>

      <form class="stack form-stack" (ngSubmit)="save()">
        <p class="group-label">Identidad</p>
        <fieldset class="card" [disabled]="!admin() || feedback.busy()">
          <relay-card-head icon="house" tone="orange" title="Nombre y forma de compartir" [divided]="true" />
          <label class="form-field">
            <span class="form-field__label">Nombre del hogar</span>
            <input class="form-field__input" name="name" placeholder="Ej. Casa García" [(ngModel)]="data.name" />
          </label>
          <div class="set-list">
            <div class="set-row tone-orange">
              <span class="set-icon"><relay-icon name="users" /></span>
              <span class="set-text"><strong>Se muestra como</strong><small>Cómo se nombra al conjunto de miembros en la interfaz.</small></span>
              <span class="set-control">
                <select class="select inline-select" name="moniker" aria-label="Se muestra como" [(ngModel)]="data.moniker">
                  <option value="Family">Familia</option>
                  <option value="Group">Grupo</option>
                </select>
              </span>
            </div>
            <div class="set-row tone-green">
              <span class="set-icon"><relay-icon name="wallet" /></span>
              <span class="set-text"><strong>Cuentas nuevas</strong><small>Si las cuentas que se creen las verá el resto del hogar.</small></span>
              <span class="set-control">
                <select class="select inline-select" name="default_account_sharing" aria-label="Cuentas nuevas" [(ngModel)]="data.default_account_sharing">
                  <option value="private">Privadas por defecto</option>
                  <option value="shared">Compartidas con el hogar</option>
                </select>
              </span>
            </div>
          </div>
        </fieldset>

        <p class="group-label">Región y formato</p>
        <fieldset class="card" [disabled]="!admin() || feedback.busy()">
          <relay-card-head icon="globe" tone="blue" title="Región" subtitle="Afecta a fechas, números y al calendario de informes." [divided]="true" />
          <div class="set-list">
            <div class="set-row tone-green">
              <span class="set-icon"><relay-icon name="banknote" /></span>
              <span class="set-text"><strong>Moneda principal</strong><small>{{ currencyName(data.currency) }} · en ella se suman patrimonio e informes.</small></span>
              <span class="set-control">
                <select class="select inline-select" name="currency" aria-label="Moneda principal" [(ngModel)]="data.currency">
                  @for (code of currencies(); track code) {
                    <option [value]="code">{{ code }}</option>
                  }
                </select>
              </span>
            </div>
            <div class="set-row tone-blue">
              <span class="set-icon"><relay-icon name="globe" /></span>
              <span class="set-text"><strong>País</strong><small>Para festivos, formato y valores por defecto.</small></span>
              <span class="set-control">
                <select class="select inline-select" name="country" aria-label="País" [(ngModel)]="data.country">
                  @for (option of countries(); track option.value) {
                    <option [value]="option.value">{{ option.label }}</option>
                  }
                </select>
              </span>
            </div>
            <div class="set-row tone-violet">
              <span class="set-icon"><relay-icon name="languages" /></span>
              <span class="set-text"><strong>Idioma del hogar</strong><small>El que usan los miembros con idioma automático.</small></span>
              <span class="set-control">
                <select class="select inline-select" name="locale" aria-label="Idioma" [(ngModel)]="data.locale">
                  @for (option of locales(); track option.value) {
                    <option [value]="option.value">{{ option.label }}</option>
                  }
                </select>
              </span>
            </div>
            <div class="set-row tone-indigo">
              <span class="set-icon"><relay-icon name="calendar-days" /></span>
              <span class="set-text"><strong>Formato de fecha</strong><small>Hoy se mostraría como <b class="sample">{{ dateSample(data.date_format) }}</b></small></span>
              <span class="set-control">
                <select class="select inline-select" name="date_format" aria-label="Formato de fecha" [(ngModel)]="data.date_format">
                  @for (option of dateFormats(); track option.value) {
                    <option [value]="option.value">{{ option.label }}</option>
                  }
                </select>
              </span>
            </div>
            <div class="set-row tone-orange">
              <span class="set-icon"><relay-icon name="clock" /></span>
              <span class="set-text"><strong>Zona horaria</strong><small>Ahora son las <b class="sample">{{ timeSample(data.timezone) }}</b> en esa zona.</small></span>
              <span class="set-control">
                <select class="select inline-select" name="timezone" aria-label="Zona horaria" [(ngModel)]="data.timezone">
                  @for (zone of timezones(); track zone) {
                    <option [value]="zone">{{ zone }}</option>
                  }
                </select>
              </span>
            </div>
          </div>
        </fieldset>

        <section class="card">
          <relay-card-head icon="banknote" tone="green" title="Monedas disponibles" subtitle="La principal y las demás que se pueden usar en cuentas y movimientos."
            [count]="extraCurrencies().length + 1">
            @if (admin()) {
              <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="openCurrencies()">
                <relay-icon name="pencil-line" />Gestionar
              </button>
            }
          </relay-card-head>
          <div class="currency-summary">
            <div class="currency-base">
              <span class="mini-label">Principal</span>
              <span class="currency-code">{{ data.currency }}</span>
              <small>{{ currencyName(data.currency) }}</small>
            </div>
            <div>
              <span class="mini-label">Adicionales</span>
              <span class="pills">
                @for (code of extraCurrencies().slice(0, 12); track code) {
                  <span class="tag-soft tone-green" [title]="currencyName(code)">{{ code }}</span>
                } @empty {
                  <small>Ninguna; solo se usa la moneda principal.</small>
                }
                @if (extraCurrencies().length > 12) {
                  <span class="tag-soft tone-gray">+{{ extraCurrencies().length - 12 }}</span>
                }
              </span>
            </div>
          </div>
        </section>

        <p class="group-label">Informes</p>
        <fieldset class="card" [disabled]="!admin() || feedback.busy()">
          <relay-card-head icon="chart-column" tone="violet" title="Mes contable" subtitle="Cómo se agrupan los movimientos por mes en informes y gráficos." [divided]="true" />
          <div class="set-list">
            <div class="set-row tone-violet">
              <span class="set-icon"><relay-icon name="calendar-range" /></span>
              <span class="set-text">
                <strong>El mes empieza el día</strong>
                <small>{{ data.month_start_day > 1 ? 'Cada mes irá del día ' + data.month_start_day + ' al ' + (data.month_start_day - 1) + ' del mes siguiente.' : 'Meses naturales, del 1 al último día.' }}</small>
              </span>
              <span class="set-control">
                <select class="select inline-select narrow" name="month_start_day" aria-label="El mes empieza el día" [(ngModel)]="data.month_start_day">
                  @for (day of days; track day) {
                    <option [ngValue]="day">{{ day }}</option>
                  }
                </select>
              </span>
            </div>
          </div>
        </fieldset>

        @if (admin()) {
          <div class="save-bar" [class.save-bar--dirty]="dirty()">
            <span class="save-state">
              <relay-icon [name]="dirty() ? 'circle-alert' : 'circle-check'" />
              {{ dirty() ? 'Tienes cambios sin guardar' : 'Todo guardado' }}
            </span>
            <button type="button" class="button button--secondary" [disabled]="feedback.busy() || !dirty()" (click)="reset()">Descartar</button>
            <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !dirty()"><relay-icon name="check" />Guardar cambios</button>
          </div>
        }
      </form>
    }

    <dialog #currencyDialog class="currency-dialog" (cancel)="$event.preventDefault(); closeCurrencies()" (close)="currenciesOpen.set(false)">
      @if (currenciesOpen()) {
        <form class="currency-body" (ngSubmit)="saveCurrencies()">
          <relay-card-head icon="banknote" tone="green" title="Gestionar monedas" subtitle="Elige qué monedas se pueden usar además de la principal." />
          <div class="currency-tools">
            <button type="button" class="link-button" (click)="selectAll()">Seleccionar todas</button>
            <button type="button" class="link-button" (click)="baseOnly()">Solo la principal</button>
            <span class="tag-soft tone-green" role="status" aria-live="polite">{{ selected().size + 1 }} seleccionadas</span>
          </div>
          <label class="search">
            <relay-icon name="search" />
            <input type="search" name="currency_query" placeholder="Buscar moneda…" aria-label="Buscar moneda" [ngModel]="query()" (ngModelChange)="query.set($event)" />
          </label>
          <div class="currency-list" role="group" aria-label="Monedas">
            @for (currency of filteredCurrencies(); track currency.code) {
              <label class="currency-row" [class.base]="currency.code === form()?.currency">
                <input type="checkbox" [checked]="currency.code === form()?.currency || selected().has(currency.code)"
                  [disabled]="currency.code === form()?.currency" (change)="toggleCurrency(currency.code)" />
                <strong>{{ currency.code }}</strong>
                <span class="muted">{{ currency.name }}</span>
                @if (currency.code === form()?.currency) {
                  <span class="tag-soft tone-orange">Principal</span>
                }
              </label>
            } @empty {
              <p class="empty" style="padding: 12px">Ninguna moneda coincide.</p>
            }
          </div>
          <div class="actions">
            <button type="button" class="button button--secondary" (click)="closeCurrencies()">Cancelar</button>
            <button type="submit" class="button button--primary" [disabled]="feedback.busy()">Guardar monedas</button>
          </div>
        </form>
      }
    </dialog>
  `,
})
export class FamilySection {
  private readonly api = inject(SettingsApi);
  private readonly session = inject(Session);
  protected readonly feedback = new Feedback();
  protected readonly ready = this.feedback.ready;
  protected readonly admin = computed(() => !!this.session.user()?.admin);
  protected readonly original = signal<FamilySettings | null>(null);
  protected readonly form = signal<FamilyForm | null>(null);
  protected readonly days = Array.from({ length: 28 }, (_, index) => index + 1);
  private readonly catalog = allCurrencies();
  protected readonly currencies = computed(() => {
    const codes = this.catalog.map((currency) => currency.code);
    const current = this.original()?.currency;
    return current && !codes.includes(current) ? [current, ...codes] : codes;
  });
  protected readonly extraCurrencies = computed(() => {
    const base = this.original()?.currency;
    return (this.original()?.enabled_currencies ?? []).filter((code) => code !== base);
  });
  protected readonly currenciesOpen = signal(false);
  protected readonly selected = signal(new Set<string>());
  protected readonly query = signal('');
  private readonly currencyDialog = viewChild.required<ElementRef<HTMLDialogElement>>('currencyDialog');
  protected readonly filteredCurrencies = computed(() => {
    const base = this.form()?.currency;
    const query = this.query().trim().toLowerCase();
    const list = [...this.catalog].sort((a, b) => Number(b.code === base) - Number(a.code === base) || a.code.localeCompare(b.code));
    return query ? list.filter((currency) => `${currency.code} ${currency.name}`.toLowerCase().includes(query)) : list;
  });
  protected readonly countries = computed(() => withCurrent(COUNTRY_OPTIONS, this.original()?.country));
  protected readonly locales = computed(() => withCurrent(LOCALE_OPTIONS, this.original()?.locale));
  protected readonly dateFormats = computed(() => withCurrent(DATE_FORMAT_OPTIONS, this.original()?.date_format));
  protected readonly timezones = computed(() => timezoneOptions(this.original()?.timezone));

  constructor() {
    void this.feedback.load(async () => this.apply(await this.api.family()));
  }

  protected reset(): void {
    const original = this.original();
    if (original) this.apply(original);
  }

  /** True while the form differs from what is stored. */
  protected dirty(): boolean {
    const original = this.original();
    const form = this.form();
    if (!original || !form) return false;
    const { id: _id, enabled_currencies: _currencies, ...stored } = original;
    return JSON.stringify(stored) !== JSON.stringify(form);
  }

  /** Today rendered with a Ruby strftime format such as "%d-%m-%Y". */
  protected dateSample(format: string): string {
    return strftimeSample(format, new Date());
  }

  protected timeSample(zone: string | null): string {
    try {
      return new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: zone || undefined }).format(new Date());
    } catch {
      return '—';
    }
  }

  protected currencyName(code: string): string {
    return currencyNames?.of(code) ?? code;
  }

  protected openCurrencies(): void {
    this.selected.set(new Set(this.extraCurrencies()));
    this.query.set('');
    this.currenciesOpen.set(true);
    this.currencyDialog().nativeElement.showModal();
  }

  protected closeCurrencies(): void {
    this.currencyDialog().nativeElement.close();
  }

  protected baseOnly(): void {
    this.selected.set(new Set());
  }

  protected selectAll(): void {
    const base = this.form()?.currency;
    this.selected.set(new Set(this.catalog.map((currency) => currency.code).filter((code) => code !== base)));
  }

  protected toggleCurrency(code: string): void {
    this.selected.update((current) => {
      const next = new Set(current);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  protected async saveCurrencies(): Promise<void> {
    const base = this.original()?.currency;
    if (!base) return;
    const ok = await this.feedback.run('Monedas actualizadas', async () => {
      this.apply(await this.api.updateFamily({ enabled_currencies: [base, ...[...this.selected()].filter((code) => code !== base)] }));
    });
    if (ok) this.closeCurrencies();
  }

  protected async save(): Promise<void> {
    const data = this.form();
    if (!data) return;
    await this.feedback.run('Ajustes del hogar guardados', async () => {
      this.apply(await this.api.updateFamily({ ...data, name: data.name?.trim() || null }));
      await this.session.refresh();
    });
  }

  private apply(settings: FamilySettings): void {
    this.original.set(settings);
    const { id: _id, enabled_currencies: _currencies, ...form } = settings;
    this.form.set({ ...form });
  }
}

@Component({
  selector: 'relay-settings-members',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, SettingsHead, CardHead, Callout, SettingsSkeleton, UserAvatar],
  styles: [
    SECTION_STYLES,
    `
      .role-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
      .role-stat { display: flex; flex-direction: column; gap: 2px; padding: 14px 16px; border-radius: 12px;
        background-color: color-mix(in oklab, var(--tone) 8%, var(--color-container)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 22%, transparent); }
      .role-count { font-size: 26px; font-weight: var(--font-weight-semibold); line-height: 1.1; color: var(--tone); }
      .role-name { font-size: 12px; font-weight: var(--font-weight-medium); letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-secondary); }
      .avatar { display: grid; place-items: center; flex-shrink: 0; width: 40px; height: 40px; overflow: hidden; border-radius: 999px; font-size: 14px; font-weight: var(--font-weight-semibold);
        color: var(--color-white); background-image: linear-gradient(135deg, var(--tone), color-mix(in oklab, var(--tone) 55%, var(--color-violet-500))); }
      .member-row--off .avatar { filter: grayscale(1); opacity: 0.6; }
      .member-row--off .set-text { opacity: 0.6; }
      .set-text strong .tag-soft { margin-left: 6px; vertical-align: 1px; }
      .tag-soft relay-icon { font-size: 12px; }
      .role-select { width: auto; min-width: 160px; padding: 6px 8px; font-size: 13px; }
      .invite-form { align-items: flex-end; }
      .invite-link { display: flex; align-items: center; gap: 6px; grid-column: 2 / -1; min-width: 0; margin-top: -4px; }
      @media (max-width: 640px) { .invite-link { grid-column: 1 / -1; } }
      .invite-link input { flex: 1; min-width: 0; padding: 6px 10px; border: 1px solid var(--border-secondary); border-radius: 8px;
        font-size: 12.5px; font-family: var(--font-mono, monospace); color: var(--text-secondary); background-color: var(--color-surface-inset); }
      .invite-link .copied { color: var(--color-green-500); }
    `,
  ],
  template: `
    <relay-settings-head icon="users" tone="blue" title="Miembros" subtitle="Quién forma parte del hogar y con qué permisos." />
    @if (!ready()) {
      <relay-settings-skeleton shape="stats:3 card:3 label block:180 card:1" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    @if (members().length) {
      <div class="role-strip">
        @for (stat of roleStats(); track stat.role) {
          <div class="role-stat" [class]="'role-stat ' + roleTone(stat.role)">
            <span class="role-count">{{ stat.count }}</span>
            <span class="role-name">{{ stat.label }}</span>
          </div>
        }
      </div>
    }

    <section class="card">
      <relay-card-head icon="users" tone="blue" title="Miembros del hogar" [count]="members().length" [divided]="true" />
      <div class="set-list">
        @for (member of members(); track member.id) {
          <div class="set-row member-row" [class.member-row--off]="!member.active">
            <span class="avatar" [class]="'avatar ' + roleTone(member.role)" aria-hidden="true"><relay-user-avatar [src]="member.avatar_url" [initials]="initials(member)" /></span>
            <span class="set-text">
              <strong>{{ fullName(member) }}@if (member.id === session.user()?.id) { <span class="tag-soft tone-indigo">Tú</span> }</strong>
              <small>{{ member.active ? roleHint(member.role) : 'Usuario desactivado' }}</small>
            </span>
            <span class="set-control">
              @if (canChangeRole(member)) {
                <select class="select role-select" [attr.aria-label]="'Rol de ' + fullName(member)" [ngModel]="member.role"
                  [disabled]="feedback.busy()" (ngModelChange)="changeRole(member, $event)">
                  <option value="admin">Administrador</option>
                  <option value="member">Miembro</option>
                  <option value="guest">Invitado</option>
                </select>
              } @else {
                <span class="tag-soft" [class]="'tag-soft ' + roleTone(member.role)"><relay-icon [name]="roleIcon(member.role)" />{{ roleLabel(member.role) }}</span>
              }
              @if (admin() && member.id !== session.user()?.id) {
                @if (removing() === member.id) {
                  <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()" (click)="remove(member)">
                    Quitar del hogar
                  </button>
                  <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="removing.set(null)">Cancelar</button>
                } @else {
                  <button type="button" class="icon-button" [disabled]="feedback.busy()" [attr.aria-label]="'Quitar a ' + fullName(member) + ' del hogar'"
                    title="Quitar del hogar" (click)="removing.set(member.id)"><relay-icon name="user-x" /></button>
                }
              }
            </span>
          </div>
        } @empty {
          <p class="skeleton skeleton-row" style="margin: 16px">&nbsp;</p>
        }
      </div>
    </section>

    @if (admin()) {
      <p class="group-label">Invitaciones</p>
      <section class="card card--soft">
        <relay-card-head icon="user-plus" tone="green" title="Invitar a alguien" subtitle="Relay prepara la invitación y la envía por correo si el servidor lo tiene configurado." />
        <form class="inline-form invite-form" (ngSubmit)="invite()">
          <label class="form-field">
            <span class="form-field__label">Correo electrónico</span>
            <input class="form-field__input" type="email" name="email" required placeholder="nombre@ejemplo.com" [(ngModel)]="email" />
          </label>
          <label class="form-field" style="flex: 0 1 160px">
            <span class="form-field__label">Rol</span>
            <select class="form-field__input" name="role" [(ngModel)]="role">
              <option value="member">Miembro</option>
              <option value="guest">Invitado</option>
            </select>
          </label>
          <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !email.trim()">
            <relay-icon name="user-plus" />Invitar
          </button>
        </form>
        <relay-callout kind="info" icon="link-2">Cada invitación pendiente tiene un enlace para compartirlo a mano. Caduca a los 3 días y solo sirve para el correo invitado.</relay-callout>
      </section>

      <section class="card">
        <relay-card-head icon="mail" tone="orange" title="Pendientes" [count]="invitations().length" [divided]="true" />
        <div class="set-list">
          @for (invitation of invitations(); track invitation.id) {
            <div class="set-row tone-orange">
              <span class="set-icon"><relay-icon name="mail" /></span>
              <span class="set-text">
                <strong>{{ invitation.email }}</strong>
                <small>{{ roleLabel(invitation.role) }} · caduca el {{ day(invitation.expires_at) }}</small>
              </span>
              <span class="set-control">
                <button type="button" class="button button--outline-danger button--small" [disabled]="feedback.busy()"
                  (click)="revoke(invitation)">{{ confirming() === invitation.id ? '¿Seguro?' : 'Revocar' }}</button>
              </span>
              @if (inviteLink(invitation); as link) {
                <span class="invite-link">
                  <input #linkInput type="text" readonly [value]="link" [attr.aria-label]="'Enlace de invitación para ' + invitation.email"
                    (focus)="linkInput.select()" />
                  <button type="button" class="icon-button" [class.copied]="copied() === invitation.id"
                    [attr.aria-label]="copied() === invitation.id ? 'Enlace copiado' : 'Copiar el enlace'" title="Copiar el enlace"
                    (click)="copyLink(invitation, linkInput)">
                    <relay-icon [name]="copied() === invitation.id ? 'check' : 'copy'" />
                  </button>
                </span>
              }
            </div>
          } @empty {
            <p class="empty" style="padding: 14px 16px">No hay invitaciones pendientes.</p>
          }
        </div>
      </section>
    }
  `,
})
export class MembersSection {
  private readonly api = inject(SettingsApi);
  private readonly http = inject(Api);
  protected readonly session = inject(Session);
  protected readonly feedback = new Feedback();
  protected readonly ready = this.feedback.ready;
  protected readonly members = signal<Member[]>([]);
  protected readonly invitations = signal<PendingInvitation[]>([]);
  protected readonly confirming = signal<string | null>(null);
  /** Member whose removal awaits confirmation. */
  protected readonly removing = signal<string | null>(null);
  /** Invitation whose link was just copied. */
  protected readonly copied = signal<string | null>(null);
  private copiedTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly admin = computed(() => !!this.session.user()?.admin);
  private readonly superAdmin = computed(() => this.session.user()?.role === 'super_admin');
  protected readonly day = formatDay;
  protected email = '';
  protected role: 'member' | 'guest' = 'member';

  constructor() {
    void this.load().finally(() => this.ready.set(true));
  }

  protected fullName(member: Member): string {
    return [member.first_name, member.last_name].filter(Boolean).join(' ') || 'Sin nombre';
  }

  protected initials(member: Member): string {
    return `${member.first_name?.[0] ?? ''}${member.last_name?.[0] ?? ''}`.toUpperCase() || '?';
  }

  protected roleLabel(role: string): string {
    return ROLE_LABELS[role as MemberRole] ?? role;
  }

  protected roleTone(role: string): string {
    return ({ super_admin: 'tone-violet', admin: 'tone-indigo', member: 'tone-blue', guest: 'tone-gray' } as Record<string, string>)[role] ?? 'tone-gray';
  }

  protected roleIcon(role: string): string {
    return ({ super_admin: 'shield-check', admin: 'shield', member: 'user', guest: 'eye' } as Record<string, string>)[role] ?? 'user';
  }

  protected roleHint(role: string): string {
    return (
      ({
        super_admin: 'Superadministrador · gestiona la instancia y los roles',
        admin: 'Administrador · gestiona el hogar y sus ajustes',
        member: 'Miembro · usa sus cuentas y las compartidas',
        guest: 'Invitado · acceso de solo lectura',
      } as Record<string, string>)[role] ?? this.roleLabel(role)
    );
  }

  protected readonly roleStats = computed(() => {
    const order: MemberRole[] = ['super_admin', 'admin', 'member', 'guest'];
    return order
      .map((role) => ({ role, label: ROLE_LABELS[role], count: this.members().filter((member) => member.role === role && member.active).length }))
      .filter((stat) => stat.count > 0);
  });

  /** Relay lets instance administrators change roles, never their own or another super admin's. */
  protected canChangeRole(member: Member): boolean {
    return this.superAdmin() && member.role !== 'super_admin' && member.id !== this.session.user()?.id;
  }

  protected async changeRole(member: Member, role: MemberRole): Promise<void> {
    if (role === member.role) return;
    const ok = await this.feedback.run(`${this.fullName(member)} ahora es ${this.roleLabel(role).toLowerCase()}`, () =>
      this.api.changeRole(member.id, role),
    );
    // On failure, rebuild the rows so each select shows the stored role again.
    if (!ok) this.members.set([]);
    await this.loadMembers();
  }

  /** Same rules as classic: administrators only, never themselves, never someone with accounts in another family. */
  protected async remove(member: Member): Promise<void> {
    this.removing.set(null);
    await this.feedback.run(`${this.fullName(member)} ya no forma parte del hogar`, async () => {
      await this.http.delete(`/family_members/${encodeURIComponent(member.id)}`);
      this.members.update((list) => list.filter((item) => item.id !== member.id));
      this.invitations.set(await this.api.invitations());
    });
  }

  /** The manual link opens the invitation in the interface it is shared from (same path in both). */
  protected inviteLink(invitation: PendingInvitation): string | null {
    return invitation.accept_path ? `${window.location.origin}${invitation.accept_path}` : null;
  }

  protected async copyLink(invitation: PendingInvitation, input: HTMLInputElement): Promise<void> {
    const link = this.inviteLink(invitation);
    if (!link) return;
    let done = false;
    try {
      // The clipboard API needs a secure context; Relay is often served over plain HTTP on the LAN.
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(link);
        done = true;
      }
    } catch {
      done = false;
    }
    if (!done) {
      input.focus();
      input.select();
      done = typeof document.execCommand === 'function' && document.execCommand('copy');
    }
    if (!done) {
      this.feedback.error.set('No se pudo copiar: el enlace queda seleccionado para copiarlo con Ctrl+C.');
      return;
    }
    this.copied.set(invitation.id);
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copied.set(null), 2000);
  }

  protected async invite(): Promise<void> {
    const email = this.email.trim();
    if (!email) return;
    const ok = await this.feedback.run(`Invitación preparada para ${email}: copia su enlace en Pendientes`, async () => {
      await this.api.createInvitation(email, this.role);
      this.invitations.set(await this.api.invitations());
    });
    if (ok) this.email = '';
  }

  protected async revoke(invitation: Invitation): Promise<void> {
    if (this.confirming() !== invitation.id) {
      this.confirming.set(invitation.id);
      return;
    }
    this.confirming.set(null);
    await this.feedback.run('Invitación revocada', async () => {
      await this.api.revokeInvitation(invitation.id);
      this.invitations.update((list) => list.filter((item) => item.id !== invitation.id));
    });
  }

  private async load(): Promise<void> {
    await this.feedback.run(null, async () => {
      const [, invitations] = await Promise.all([this.loadMembers(), this.admin() ? this.api.invitations() : null]);
      if (invitations) this.invitations.set(invitations);
    });
  }

  private async loadMembers(): Promise<void> {
    const members = await this.api.members();
    const order: Record<string, number> = { super_admin: 0, admin: 1, member: 2, guest: 3 };
    this.members.set(members.sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9) || this.fullName(a).localeCompare(this.fullName(b))));
  }
}
