import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { formatMoney } from '../../core/format';
import { type MerchantChanges, type SettingsMerchant, SettingsApi } from '../../core/settings';
import { Transactions } from '../../core/transactions';
import { merchantTone } from '../../shared/category-picker';
import { Icon } from '../../shared/icon';
import { CatalogDialog } from './catalog-dialog';
import { CATALOG_STYLES, CatalogUsage, HEX, type Usage, sortByName } from './catalog-shared';
import { Feedback, SECTION_STYLES, SWATCHES } from './shared';
import { Callout, SettingsHead, SettingsSkeleton } from './ui';

type MerchantFilter = 'all' | 'used' | 'unused';

@Component({
  selector: 'relay-settings-merchants',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, SettingsHead, Callout, CatalogDialog, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    CATALOG_STYLES,
    `
      :host { --tone: var(--color-yellow-600); }
      /* Every tile has the same height: name, usage line and bar always take their place, with or without figures. */
      .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 10px; }
      .tile { --mark: var(--tone); position: relative; display: grid; grid-template-columns: 44px minmax(0, 1fr); align-items: center; gap: 12px;
        height: 78px; padding: 0 14px; border-radius: 12px; background-color: var(--color-container); box-shadow: var(--shadow-border-xs);
        transition: box-shadow 120ms ease; }
      .tile:hover { box-shadow: var(--shadow-border-md); }
      .tile .hover-actions, .tile .confirm { position: absolute; top: 50%; right: 10px; padding: 2px; border-radius: 9px; transform: translateY(-50%);
        background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
      .mark { display: grid; place-items: center; flex-shrink: 0; width: 44px; height: 44px; overflow: hidden; border-radius: 12px;
        font-size: 17px; font-weight: var(--font-weight-semibold); text-transform: uppercase; color: var(--mark);
        background-color: color-mix(in oklab, var(--mark) 14%, transparent); }
      .mark img { width: 100%; height: 100%; object-fit: cover; background-color: var(--color-white); }
      .mark--lg { width: 64px; height: 64px; border-radius: 18px; font-size: 22px; }
      .tile-main { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
      .tile-name { display: flex; align-items: center; gap: 6px; min-width: 0; }
      .tile-name strong { overflow: hidden; font-size: 14.5px; font-weight: var(--font-weight-semibold); text-overflow: ellipsis; white-space: nowrap; }
      .tile .usage { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .tile .meter { height: 3px; }
      .tile .meter > span { background-color: var(--mark); }
      .kind-provider { --tone: var(--color-blue-500); flex-shrink: 0; }
      .confirm { display: flex; align-items: center; gap: 6px; }
      .logo-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
      .file { position: relative; overflow: hidden; }
      .file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    `,
  ],
  template: `
    <relay-settings-head icon="store" tone="yellow" title="Comercios"
      subtitle="Dónde gastas: nombre, color, web y logotipo. Los del proveedor bancario se comparten entre hogares.">
      <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="openMerge()">
        <relay-icon name="layers" />Fusionar
      </button>
      <button type="button" class="button button--primary button--small" (click)="openEditor(null)">
        <relay-icon name="plus" />Nuevo comercio
      </button>
    </relay-settings-head>
    @if (!ready()) {
      <relay-settings-skeleton shape="stats:4 block:560" />
    }

    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    <dl class="kv">
      <div class="tone-yellow"><dt>Comercios</dt><dd>{{ merchants().length }}</dd></div>
      <div><dt>Con movimientos</dt><dd>{{ count('used') }}</dd></div>
      <div><dt>Sin movimientos</dt><dd>{{ count('unused') }}</dd></div>
      <div><dt>Con logotipo</dt><dd>{{ withLogo() }}</dd></div>
    </dl>

    <section class="card board">
      <div class="toolbar-row">
        <div class="filters" role="group" aria-label="Filtrar comercios">
          @for (option of filters; track option.value) {
            <button type="button" class="filter" [attr.aria-pressed]="filter() === option.value" (click)="filter.set(option.value)">
              {{ option.label }} <b>{{ count(option.value) }}</b>
            </button>
          }
        </div>
        <label class="search">
          <relay-icon name="search" />
          <input type="search" placeholder="Buscar comercio…" aria-label="Buscar comercio" [ngModel]="query()" (ngModelChange)="query.set($event)" />
        </label>
      </div>
      <div class="tiles">
        @for (merchant of visible(); track merchant.id) {
          <article class="tile" [style.--mark]="tone(merchant)">
            <span class="mark" aria-hidden="true">
              @if (merchant.logo_url && !broken().has(merchant.logo_url) ? merchant.logo_url : null; as url) {
                <img [src]="url" alt="" width="44" height="44" loading="lazy" (error)="markBroken(url)" />
              } @else {
                {{ merchant.name.trim().charAt(0) }}
              }
            </span>
            <span class="tile-main">
              <span class="tile-name">
                <strong [title]="merchant.name">{{ merchant.name }}</strong>
                @if (!isFamily(merchant)) {
                  <span class="tag-soft kind-provider" title="Comercio del proveedor bancario">Proveedor</span>
                }
              </span>
              <span class="usage">
                @if (usage().get(merchant.id); as used) {
                  <strong>{{ used.count }}</strong> {{ used.count === 1 ? 'movimiento' : 'movimientos' }} ·
                  <strong class="privacy-sensitive">{{ money(used.expense || used.income) }}</strong>
                } @else {
                  Sin movimientos en 12 meses
                }
              </span>
              <span class="meter"><span [style.width.%]="usage().get(merchant.id)?.weight ?? 0"></span></span>
            </span>
            @if (deletingId() === merchant.id) {
              <span class="confirm">
                <button type="button" class="button button--danger button--small" [disabled]="feedback.busy()" (click)="remove(merchant)">
                  {{ isFamily(merchant) ? 'Eliminar' : 'Desvincular' }}
                </button>
                <button type="button" class="mini" aria-label="Cancelar" (click)="deletingId.set(null)"><relay-icon name="x" /></button>
              </span>
            } @else {
              <span class="hover-actions">
                <button type="button" class="mini" title="Editar" [attr.aria-label]="'Editar ' + merchant.name" (click)="openEditor(merchant)">
                  <relay-icon name="pencil-line" />
                </button>
                <button type="button" class="mini mini--danger" [title]="isFamily(merchant) ? 'Eliminar' : 'Desvincular'"
                  [attr.aria-label]="(isFamily(merchant) ? 'Eliminar ' : 'Desvincular ') + merchant.name" (click)="deletingId.set(merchant.id)">
                  <relay-icon name="trash-2" />
                </button>
              </span>
            }
          </article>
        } @empty {
          <div class="empty-state" style="grid-column: 1 / -1">
            <relay-icon [name]="loaded() ? 'store' : 'loader-circle'" [class.spin]="!loaded()" />
            {{ loaded() ? 'No hay comercios que coincidan.' : 'Cargando comercios…' }}
          </div>
        }
      </div>
    </section>

    @if (editor(); as current) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="current === 'new' ? 'Nuevo comercio' : 'Editar comercio'" icon="store" [tone]="previewTone()"
        (closed)="closeEditor()">
        <section class="dlg-hero" [style.--tone]="previewTone()">
          <span class="mark mark--lg" [style.--mark]="previewTone()" aria-hidden="true">
            @if (logoPreview() || (current !== 'new' && current.logo_url && !removeLogo())) {
              <img [src]="logoPreview() || (current !== 'new' ? current.logo_url : '')" alt="" width="64" height="64" />
            } @else {
              {{ (nameValue().trim() || '?').charAt(0) }}
            }
          </span>
          <div class="dlg-hero-text">
            <strong>{{ nameValue().trim() || 'Sin nombre' }}</strong>
            <small>{{ current === 'new' || isFamily(current) ? 'Comercio del hogar' : 'Comercio del proveedor: al cambiarle el nombre pasa a ser del hogar' }}</small>
          </div>
        </section>
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="pencil-line" />Datos</h3>
          <label class="form-field">
            <span class="form-field__label">Nombre</span>
            <input class="form-field__input" name="name" required [ngModel]="nameValue()" (ngModelChange)="nameValue.set($event)" />
          </label>
          <label class="form-field">
            <span class="form-field__label">Web</span>
            <input class="form-field__input" name="website" type="url" placeholder="https://…" [(ngModel)]="website" />
          </label>
        </section>
        @if (current === 'new' || isFamily(current)) {
          <section class="txd-card">
            <h3 class="txd-card-title"><relay-icon name="palette" />Color</h3>
            <div class="swatch-grid">
              @for (swatch of swatches; track swatch) {
                <button type="button" class="swatch-big" [style.--swatch]="swatch" [attr.aria-pressed]="color() === swatch"
                  [attr.aria-label]="'Color ' + swatch" (click)="color.set(swatch)"></button>
              }
              <label class="custom-color" title="Color personalizado" [style.background-color]="custom() ? color() : null">
                @if (!custom()) {
                  <relay-icon name="plus" />
                }
                <input type="color" [value]="color()" (input)="color.set($any($event.target).value)" aria-label="Color personalizado" />
              </label>
            </div>
          </section>
        }
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="upload" />Logotipo</h3>
          <div class="logo-row">
            <label class="button button--outline button--small file">
              <relay-icon name="upload" />{{ logoFile() ? logoFile()!.name : 'Subir imagen' }}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" (change)="pickLogo($any($event.target).files?.[0] ?? null)" />
            </label>
            @if (logoFile()) {
              <button type="button" class="button button--secondary button--small" (click)="pickLogo(null)">Quitar selección</button>
            } @else if (current !== 'new' && current.logo_url) {
              <button type="button" class="button button--secondary button--small" (click)="removeLogo.set(!removeLogo())">
                {{ removeLogo() ? 'Mantener logotipo' : 'Quitar logotipo propio' }}
              </button>
            }
          </div>
          <p class="hint">PNG, JPG, WebP o SVG. Si no subes ninguno, se muestra su inicial con el color elegido.</p>
        </section>
        <button dialog-actions type="button" class="button button--secondary" (click)="closeEditor()">Cancelar</button>
        <button dialog-actions type="button" class="button button--primary" [disabled]="feedback.busy() || !nameValue().trim()" (click)="save()">
          <relay-icon name="check" />{{ current === 'new' ? 'Crear' : 'Guardar cambios' }}
        </button>
      </relay-catalog-dialog>
    }

    @if (merging()) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Fusionar comercios" icon="layers" tone="var(--color-yellow-600)" [wide]="true" (closed)="merging.set(false)">
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="arrow-down-right" />Destino</h3>
          <p class="hint">Los movimientos de los seleccionados pasan al destino. Los del hogar se borran; los del proveedor solo se desvinculan.</p>
          <label class="form-field">
            <span class="form-field__label">Fusionar en</span>
            <select class="form-field__input" [ngModel]="mergeTarget()" (ngModelChange)="mergeTarget.set($event)">
              <option value="">Elige el comercio destino…</option>
              @for (merchant of merchants(); track merchant.id) {
                <option [value]="merchant.id">{{ merchant.name }}</option>
              }
            </select>
          </label>
        </section>
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="list-checks" />Comercios que desaparecen ({{ sourceCount() }})</h3>
          <div class="check-grid" role="group" aria-label="Comercios a fusionar">
            @for (merchant of merchants(); track merchant.id) {
              @if (merchant.id !== mergeTarget()) {
                <label class="check-item">
                  <input type="checkbox" [checked]="mergeSources().has(merchant.id)" (change)="toggleSource(merchant.id)" />
                  <span class="truncate">{{ merchant.name }}</span>
                </label>
              }
            }
          </div>
        </section>
        <button dialog-actions type="button" class="button button--secondary" (click)="merging.set(false)">Cancelar</button>
        <button dialog-actions type="button" class="button button--primary" [disabled]="feedback.busy() || !mergeTarget() || !sourceCount()"
          (click)="merge()"><relay-icon name="layers" />Fusionar {{ sourceCount() || '' }}</button>
      </relay-catalog-dialog>
    }
  `,
})
export class MerchantsSection {
  private readonly api = inject(SettingsApi);
  private readonly tx = inject(Transactions);
  private readonly usageApi = inject(CatalogUsage);
  protected readonly feedback = new Feedback();
  protected readonly merchants = signal<SettingsMerchant[]>([]);
  protected readonly loaded = signal(false);
  protected readonly usage = signal<Map<string, Usage>>(new Map());
  protected readonly usageLoaded = signal(false);
  /** List and usage figures both settled: the section shows its content at once. */
  protected readonly ready = computed(() => this.feedback.ready() && this.usageLoaded());
  private currency = 'EUR';
  protected readonly query = signal('');
  protected readonly filter = signal<MerchantFilter>('all');
  protected readonly filters: { value: MerchantFilter; label: string }[] = [
    { value: 'all', label: 'Todos' },
    { value: 'used', label: 'Con movimientos' },
    { value: 'unused', label: 'Sin movimientos' },
  ];
  protected readonly editor = signal<SettingsMerchant | 'new' | null>(null);
  protected readonly deletingId = signal<string | null>(null);
  protected readonly merging = signal(false);
  protected readonly mergeTarget = signal('');
  protected readonly mergeSources = signal(new Set<string>());
  protected readonly broken = signal(new Set<string>());
  protected readonly color = signal(SWATCHES[0]);
  protected readonly nameValue = signal('');
  protected readonly logoFile = signal<File | null>(null);
  protected readonly logoPreview = signal<string | null>(null);
  protected readonly removeLogo = signal(false);
  protected readonly swatches = SWATCHES;
  protected website = '';

  protected readonly sourceCount = computed(() => [...this.mergeSources()].filter((id) => id !== this.mergeTarget()).length);
  protected readonly withLogo = computed(() => this.merchants().filter((merchant) => merchant.logo_url).length);
  protected readonly custom = computed(() => !SWATCHES.includes(this.color()));
  protected readonly previewTone = computed(() => {
    const current = this.editor();
    if (current && current !== 'new' && !this.isFamily(current)) return this.tone(current);
    return this.color();
  });
  protected readonly visible = computed(() => {
    const term = this.query().trim().toLocaleLowerCase('es');
    const usage = this.usage();
    return this.merchants()
      .filter((merchant) => this.matchesFilter(merchant, this.filter()) && (!term || merchant.name.toLocaleLowerCase('es').includes(term)))
      .sort((a, b) => (usage.get(b.id)?.count ?? 0) - (usage.get(a.id)?.count ?? 0) || a.name.localeCompare(b.name, 'es'));
  });

  constructor() {
    void this.feedback.load(() => this.load());
    void this.loadUsage();
  }

  protected isFamily(merchant: SettingsMerchant): boolean {
    return merchant.type === 'FamilyMerchant';
  }

  protected tone(merchant: SettingsMerchant): string {
    return merchant.color && HEX.test(merchant.color) ? merchant.color : merchantTone(merchant.name);
  }

  protected count(filter: MerchantFilter): number {
    return this.merchants().filter((merchant) => this.matchesFilter(merchant, filter)).length;
  }

  protected money(cents: number): string {
    return formatMoney(cents, this.currency);
  }

  protected markBroken(url: string): void {
    this.broken.update((urls) => new Set(urls).add(url));
  }

  protected openEditor(merchant: SettingsMerchant | null): void {
    this.merging.set(false);
    this.deletingId.set(null);
    this.resetLogo();
    this.editor.set(merchant ?? 'new');
    this.nameValue.set(merchant?.name ?? '');
    this.website = merchant?.website_url ?? '';
    this.color.set(merchant?.color && HEX.test(merchant.color) ? merchant.color : SWATCHES[0]);
  }

  protected closeEditor(): void {
    this.resetLogo();
    this.editor.set(null);
  }

  protected pickLogo(file: File | null): void {
    this.resetLogo();
    if (!file) return;
    this.logoFile.set(file);
    this.logoPreview.set(URL.createObjectURL(file));
  }

  protected async save(): Promise<void> {
    const current = this.editor();
    const name = this.nameValue().trim();
    if (!current || !name) return;
    const changes: MerchantChanges = { name, website_url: this.website.trim() };
    if (current === 'new' || this.isFamily(current)) changes.color = this.color();
    if (current !== 'new' && this.removeLogo() && !this.logoFile()) changes.delete_custom_logo = true;
    const ok = await this.feedback.run(null, async () => {
      if (current === 'new') {
        await this.api.createMerchant(changes, this.logoFile());
        this.feedback.flash(`Comercio «${name}» creado`);
      } else {
        const updated = await this.api.updateMerchant(current.id, changes, this.logoFile());
        this.feedback.flash(updated.converted ? 'Comercio guardado como comercio del hogar' : 'Comercio guardado');
      }
      await this.load();
      this.tx.revision.update((value) => value + 1);
    });
    if (ok) this.closeEditor();
  }

  protected async remove(merchant: SettingsMerchant): Promise<void> {
    const family = this.isFamily(merchant);
    const ok = await this.feedback.run(family ? `Comercio «${merchant.name}» eliminado` : `«${merchant.name}» desvinculado`, async () => {
      await this.api.deleteMerchant(merchant.id);
      await this.load();
    });
    if (ok) this.deletingId.set(null);
  }

  protected openMerge(): void {
    this.closeEditor();
    this.mergeTarget.set('');
    this.mergeSources.set(new Set());
    this.merging.set(true);
  }

  protected toggleSource(id: string): void {
    this.mergeSources.update((ids) => {
      const next = new Set(ids);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected async merge(): Promise<void> {
    const sources = [...this.mergeSources()].filter((id) => id !== this.mergeTarget());
    const ok = await this.feedback.run(null, async () => {
      const result = await this.api.mergeMerchants(this.mergeTarget(), sources);
      this.feedback.flash(`${result.merged_count} comercios fusionados`);
      this.usageApi.invalidate();
      await Promise.all([this.load(), this.loadUsage()]);
    });
    if (ok) this.merging.set(false);
  }

  private matchesFilter(merchant: SettingsMerchant, filter: MerchantFilter): boolean {
    if (filter === 'all') return true;
    return this.usage().has(merchant.id) === (filter === 'used');
  }

  private resetLogo(): void {
    const preview = this.logoPreview();
    if (preview) URL.revokeObjectURL(preview);
    this.logoPreview.set(null);
    this.logoFile.set(null);
    this.removeLogo.set(false);
  }

  private async loadUsage(): Promise<void> {
    try {
      const result = await this.usageApi.load('merchant');
      this.currency = result.currency;
      this.usage.set(result.usage);
    } catch {
      /* optional context */
    } finally {
      this.usageLoaded.set(true);
    }
  }

  private async load(): Promise<void> {
    this.merchants.set(sortByName(await this.api.merchants()));
    // The transaction merchant picker reads the same list.
    this.tx.merchants.set(this.merchants().map((merchant) => ({ id: merchant.id, name: merchant.name, logo_url: merchant.logo_url })));
    this.loaded.set(true);
  }
}
