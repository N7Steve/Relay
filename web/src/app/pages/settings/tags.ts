import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { formatMoney } from '../../core/format';
import { SettingsApi, type SettingsTag } from '../../core/settings';
import { Transactions } from '../../core/transactions';
import { Icon } from '../../shared/icon';
import { TagPill } from '../../shared/pills';
import { CatalogDialog } from './catalog-dialog';
import { CATALOG_STYLES, CatalogUsage, HEX, NEUTRAL, type Usage, sortByName } from './catalog-shared';
import { Feedback, SECTION_STYLES, SWATCHES } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

@Component({
  selector: 'relay-settings-tags',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, TagPill, SettingsHead, CardHead, Callout, CatalogDialog, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    CATALOG_STYLES,
    `
      :host { --tone: var(--color-red-500); }
      /* Fixed rows (name + button, colours, preview): typing never resizes or moves the other parts. */
      .composer { display: flex; flex-direction: column; gap: 16px; }
      .composer-line { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: stretch; }
      .composer-line .button { height: auto; padding-inline: 18px; }
      .composer-part { display: grid; grid-template-columns: 96px minmax(0, 1fr); align-items: center; gap: 12px; min-height: 34px; }
      .composer-label { font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em; text-transform: uppercase;
        color: var(--text-subdued); }
      .composer .swatch-grid { grid-template-columns: repeat(auto-fill, 30px); gap: 10px; }
      .composer-pill { display: flex; min-width: 0; overflow: hidden; }
      .composer-pill relay-tag-pill { max-width: 100%; min-width: 0; }
      .field-error { margin-top: -8px; font-size: 12.5px; color: var(--color-red-500); }
      @media (max-width: 640px) { .composer-part { grid-template-columns: minmax(0, 1fr); gap: 8px; } }
      .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
      .tile { --tile: var(--tone); display: flex; flex-direction: column; gap: 10px; padding: 12px 12px 10px; border-radius: 12px;
        background-color: color-mix(in oklab, var(--tile) 5%, var(--color-container)); box-shadow: var(--shadow-border-xs);
        border-left: 3px solid var(--tile); }
      .tile-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
      .tile-head relay-tag-pill { min-width: 0; }
      .tile-head .hover-actions { margin-left: auto; }
      .tile .meter > span { background-color: var(--tile); }
      .tile--editing { gap: 12px; border-left-width: 3px; box-shadow: 0 0 0 2px color-mix(in oklab, var(--tile) 40%, transparent); }
      .tile-actions { display: flex; justify-content: flex-end; gap: 6px; }
      .tile .swatch-grid { grid-template-columns: repeat(auto-fill, 24px); gap: 8px; }
      .tile .swatch-big, .tile .custom-color { width: 24px; height: 24px; border-radius: 8px; }
    `,
  ],
  template: `
    <relay-settings-head icon="tags" tone="red" title="Etiquetas"
      subtitle="Marcas personales para agrupar movimientos que cruzan categorías: viajes, reembolsos, un proyecto… Solo las ves tú." />
    @if (!ready()) {
      <relay-settings-skeleton shape="block:190 stats:3 block:480" />
    }

    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    <section class="card card--hero" style="--tone: var(--color-red-500)">
      <relay-card-head icon="plus" tone="red" title="Nueva etiqueta" subtitle="Elige un nombre corto y un color que la distinga en la lista de movimientos." />
      <form class="composer" (ngSubmit)="create(nameInput)" novalidate>
        <div class="composer-line">
          <label class="form-field">
            <span class="form-field__label">Nombre</span>
            <input #nameInput class="form-field__input" name="name" maxlength="60" placeholder="Ej. Vacaciones 2026" autocomplete="off"
              [attr.aria-invalid]="nameMissing()" [ngModel]="name()" (ngModelChange)="name.set($event); nameMissing.set(false)" />
          </label>
          <button type="submit" class="button button--primary" [disabled]="feedback.busy()">
            <relay-icon name="plus" />Crear etiqueta
          </button>
        </div>
        @if (nameMissing()) {
          <p class="field-error" role="alert">Escribe un nombre para la etiqueta.</p>
        }
        <div class="composer-part">
          <span class="composer-label">Color</span>
          <div class="swatch-grid" role="group" aria-label="Color">
            @for (swatch of swatches; track swatch) {
              <button type="button" class="swatch-big" [style.--swatch]="swatch" [attr.aria-pressed]="color() === swatch"
                [attr.aria-label]="'Color ' + swatch" (click)="color.set(swatch)"></button>
            }
            <label class="custom-color" title="Color personalizado" [style.background-color]="custom(color()) ? color() : null">
              @if (!custom(color())) {
                <relay-icon name="plus" />
              }
              <input type="color" [value]="color()" (input)="color.set($any($event.target).value)" aria-label="Color personalizado" />
            </label>
          </div>
        </div>
        <div class="composer-part">
          <span class="composer-label">Vista previa</span>
          <span class="composer-pill"><relay-tag-pill [tag]="{ id: 'preview', name: name().trim() || 'Etiqueta', color: color() }" /></span>
        </div>
      </form>
    </section>

    <section class="card board">
      <relay-card-head icon="tag" tone="red" title="Tus etiquetas" [count]="tags().length"
        subtitle="Movimientos e importe etiquetados en los últimos 12 meses.">
        <label class="search">
          <relay-icon name="search" />
          <input type="search" placeholder="Buscar etiqueta…" aria-label="Buscar etiqueta" [ngModel]="query()" (ngModelChange)="query.set($event)" />
        </label>
      </relay-card-head>
      <div class="tiles">
        @for (tag of visible(); track tag.id) {
          @if (editing() === tag.id) {
            <form class="tile tile--editing" [style.--tile]="editColor()" (ngSubmit)="save(tag)">
              <div class="tile-head"><relay-tag-pill [tag]="{ id: tag.id, name: editName.trim() || tag.name, color: editColor() }" /></div>
              <label class="form-field">
                <span class="form-field__label">Nombre</span>
                <input class="form-field__input" name="edit-name" [(ngModel)]="editName" />
              </label>
              <div class="swatch-grid" role="group" aria-label="Color">
                @for (swatch of swatches; track swatch) {
                  <button type="button" class="swatch-big" [style.--swatch]="swatch" [attr.aria-pressed]="editColor() === swatch"
                    [attr.aria-label]="'Color ' + swatch" (click)="editColor.set(swatch)"></button>
                }
                <label class="custom-color" title="Color personalizado" [style.background-color]="custom(editColor()) ? editColor() : null">
                  <input type="color" [value]="editColor()" (input)="editColor.set($any($event.target).value)" aria-label="Color personalizado" />
                </label>
              </div>
              <div class="tile-actions">
                <button type="button" class="button button--secondary button--small" (click)="editing.set(null)">Cancelar</button>
                <button type="submit" class="button button--primary button--small" [disabled]="feedback.busy() || !editName.trim()">Guardar</button>
              </div>
            </form>
          } @else {
            <article class="tile" [style.--tile]="tag.color || neutral">
              <div class="tile-head">
                <relay-tag-pill [tag]="tag" />
                <span class="hover-actions">
                  <button type="button" class="mini" title="Editar" [attr.aria-label]="'Editar ' + tag.name" (click)="startEdit(tag)">
                    <relay-icon name="pencil-line" />
                  </button>
                  <button type="button" class="mini mini--danger" title="Eliminar" [attr.aria-label]="'Eliminar ' + tag.name" (click)="startDelete(tag)">
                    <relay-icon name="trash-2" />
                  </button>
                </span>
              </div>
              <span class="usage">
                @if (usage().get(tag.id); as used) {
                  <strong>{{ used.count }}</strong> {{ used.count === 1 ? 'movimiento' : 'movimientos' }} ·
                  <strong class="privacy-sensitive">{{ money(used.expense || used.income) }}</strong>
                } @else {
                  {{ usageLoaded() ? 'Sin uso en 12 meses' : ' ' }}
                }
              </span>
              <span class="meter"><span [style.width.%]="usage().get(tag.id)?.weight ?? 0"></span></span>
            </article>
          }
        } @empty {
          <div class="empty-state" style="grid-column: 1 / -1">
            <relay-icon [name]="loaded() ? 'tags' : 'loader-circle'" [class.spin]="!loaded()" />
            {{ !loaded() ? 'Cargando etiquetas…' : tags().length ? 'Ninguna etiqueta coincide.' : 'Aún no tienes etiquetas. Crea la primera arriba.' }}
          </div>
        }
      </div>
    </section>

    @if (deleting(); as tag) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Eliminar etiqueta" icon="trash-2" tone="var(--color-red-500)" (closed)="deleting.set(null)">
        <section class="dlg-hero" [style.--tone]="tag.color || neutral">
          <span class="avatar avatar--lg" aria-hidden="true"><relay-icon name="tag" /></span>
          <div class="dlg-hero-text">
            <strong>{{ tag.name }}</strong>
            <small>
              @if (usage().get(tag.id); as used) {
                En {{ used.count }} movimientos de los últimos 12 meses
              } @else {
                Sin uso reciente
              }
            </small>
          </div>
        </section>
        <section class="txd-card">
          <p class="danger-text">Se quitará de todos sus movimientos. Puedes pasarle sus movimientos a otra etiqueta antes de borrarla.</p>
          <label class="form-field">
            <span class="form-field__label">Pasar los movimientos a</span>
            <select class="form-field__input" [ngModel]="replacement()" (ngModelChange)="replacement.set($event)">
              <option value="">No pasar a ninguna</option>
              @for (option of tags(); track option.id) {
                @if (option.id !== tag.id) {
                  <option [value]="option.id">{{ option.name }}</option>
                }
              }
            </select>
          </label>
        </section>
        <button dialog-actions type="button" class="button button--secondary" (click)="deleting.set(null)">Cancelar</button>
        <button dialog-actions type="button" class="button button--danger" [disabled]="feedback.busy()" (click)="remove(tag)">
          <relay-icon name="trash-2" />Eliminar
        </button>
      </relay-catalog-dialog>
    }
  `,
})
export class TagsSection {
  private readonly api = inject(SettingsApi);
  private readonly tx = inject(Transactions);
  private readonly usageApi = inject(CatalogUsage);
  protected readonly feedback = new Feedback();
  protected readonly neutral = NEUTRAL;
  protected readonly tags = signal<SettingsTag[]>([]);
  protected readonly loaded = signal(false);
  protected readonly usage = signal<Map<string, Usage>>(new Map());
  protected readonly usageLoaded = signal(false);
  /** List and usage figures both settled: the section shows its content at once. */
  protected readonly ready = computed(() => this.feedback.ready() && this.usageLoaded());
  private currency = 'EUR';
  protected readonly query = signal('');
  protected readonly name = signal('');
  /** "Crear" pressed with no name: the field says so instead of a greyed-out button. */
  protected readonly nameMissing = signal(false);
  protected readonly color = signal(SWATCHES[0]);
  protected readonly editing = signal<string | null>(null);
  protected readonly editColor = signal(SWATCHES[0]);
  protected readonly deleting = signal<SettingsTag | null>(null);
  protected readonly replacement = signal('');
  protected readonly swatches = SWATCHES;
  protected readonly visible = computed(() => {
    const term = this.query().trim().toLocaleLowerCase('es');
    return this.tags().filter((tag) => !term || tag.name.toLocaleLowerCase('es').includes(term));
  });
  protected editName = '';

  constructor() {
    void this.load().finally(() => this.feedback.ready.set(true));
    void this.loadUsage();
  }

  protected custom(color: string): boolean {
    return !SWATCHES.includes(color);
  }

  protected money(cents: number): string {
    return formatMoney(cents, this.currency);
  }

  protected startEdit(tag: SettingsTag): void {
    this.deleting.set(null);
    this.editing.set(tag.id);
    this.editName = tag.name;
    this.editColor.set(tag.color && HEX.test(tag.color) ? tag.color : SWATCHES[0]);
  }

  protected startDelete(tag: SettingsTag): void {
    this.editing.set(null);
    this.replacement.set('');
    this.deleting.set(tag);
  }

  protected async create(input?: HTMLInputElement): Promise<void> {
    const name = this.name().trim();
    if (!name) {
      this.nameMissing.set(true);
      input?.focus();
      return;
    }
    const ok = await this.feedback.run(`Etiqueta «${name}» creada`, async () => {
      await this.api.createTag({ name, color: this.color() });
      await this.load();
    });
    if (ok) this.name.set('');
  }

  protected async save(tag: SettingsTag): Promise<void> {
    const ok = await this.feedback.run('Etiqueta guardada', async () => {
      await this.api.updateTag(tag.id, { name: this.editName.trim(), color: this.editColor() });
      await this.load();
    });
    if (ok) this.editing.set(null);
  }

  protected async remove(tag: SettingsTag): Promise<void> {
    const ok = await this.feedback.run(`Etiqueta «${tag.name}» eliminada`, async () => {
      await this.api.deleteTag(tag.id, this.replacement() || null);
      this.usageApi.invalidate();
      await Promise.all([this.load(), this.loadUsage()]);
    });
    if (ok) this.deleting.set(null);
  }

  private async loadUsage(): Promise<void> {
    try {
      const result = await this.usageApi.load('tag');
      this.currency = result.currency;
      this.usage.set(result.usage);
    } catch {
      /* optional context */
    } finally {
      this.usageLoaded.set(true);
    }
  }

  private async load(): Promise<void> {
    await this.feedback.run(null, async () => {
      const tags = await this.api.tags();
      this.tags.set(sortByName(tags));
      this.tx.tags.set(this.tags());
      this.loaded.set(true);
    });
  }
}
