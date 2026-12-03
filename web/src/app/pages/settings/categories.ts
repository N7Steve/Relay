import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { formatMoney } from '../../core/format';
import { Session } from '../../core/session';
import { type SettingsCategory, SettingsApi } from '../../core/settings';
import { Transactions } from '../../core/transactions';
import { Icon } from '../../shared/icon';
import { IconPicker } from '../../shared/icon-picker';
import { CategoryPill } from '../../shared/pills';
import { CatalogDialog } from './catalog-dialog';
import { CATALOG_STYLES, CatalogUsage, HEX, NEUTRAL, type Usage, sortByName } from './catalog-shared';
import { Feedback, SECTION_STYLES, SWATCHES } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

type CategoryFilter = 'all' | 'expense' | 'income' | 'unused';

interface CategoryGroup {
  root: SettingsCategory;
  children: SettingsCategory[];
  usage: Usage | null;
  kind: 'expense' | 'income' | 'unused';
}

@Component({
  selector: 'relay-settings-categories',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, NgTemplateOutlet, Icon, IconPicker, CategoryPill, SettingsHead, CardHead, Callout, CatalogDialog, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    CATALOG_STYLES,
    `
      :host { --tone: var(--color-violet-500); }
      /* One full-width row per category, its subcategories nested below (like classic Relay):
         no columns, so a category with many subcategories never leaves gaps beside the others. */
      .cat-sections { display: flex; flex-direction: column; gap: 18px; }
      .cat-section { display: flex; flex-direction: column; gap: 8px; }
      .cat-section-head { display: flex; align-items: center; gap: 10px; font-size: 11px; font-weight: var(--font-weight-semibold);
        letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-subdued); }
      .cat-section-head::after { content: ''; flex: 1; height: 1px; background-color: var(--border-primary); }
      .cat-section-head b { font-weight: inherit; color: var(--text-secondary); }
      .cat-list { display: flex; flex-direction: column; overflow: hidden; border-radius: 14px; box-shadow: var(--shadow-border-xs);
        background-color: var(--color-container); }
      .cat { --cat: var(--tone); border-top: 1px solid var(--border-primary); }
      .cat:first-child { border-top: 0; }
      .cat-row { display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(150px, 220px) 96px; align-items: center; gap: 14px;
        min-height: 60px; padding: 10px 14px; transition: background-color 120ms ease; }
      .cat-row:hover { background-color: var(--color-container-hover); }
      .cat-row .avatar { --tone: var(--cat); width: 38px; height: 38px; border-radius: 12px; font-size: 18px; }
      .cat-name { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .cat-name strong { overflow: hidden; font-size: 14.5px; font-weight: var(--font-weight-semibold); text-overflow: ellipsis; white-space: nowrap; }
      .cat-name small { font-size: 12px; color: var(--text-secondary); }
      .cat-figure { display: flex; flex-direction: column; align-items: flex-end; gap: 5px; min-width: 0; }
      .cat-figure .usage { white-space: nowrap; }
      .cat-figure .meter { width: 100%; }
      .cat-figure .meter > span { background-color: var(--cat); }
      .cat-row .hover-actions { justify-content: flex-end; }
      .cat-row--sub { min-height: 48px; padding-block: 6px; padding-left: 22px; background-color: color-mix(in oklab, var(--cat) 3%, transparent); }
      .cat-row--sub .branch { display: flex; align-items: center; gap: 6px; color: var(--cat); }
      .cat-row--sub .branch-line { font-size: 15px; opacity: 0.7; }
      .cat-row .avatar--sm { width: 30px; height: 30px; border-radius: 9px; font-size: 15px; }
      .cat-row--sub { grid-template-columns: auto minmax(0, 1fr) minmax(150px, 220px) 96px; }
      .cat-row--sub .cat-name strong { font-size: 13.5px; font-weight: var(--font-weight-medium); }
      @media (max-width: 640px) {
        .cat-row { grid-template-columns: auto minmax(0, 1fr) auto; }
        .cat-figure { grid-column: 2 / -1; grid-row: 2; align-items: stretch; }
        .cat-row--sub { padding-left: 18px; }
      }
      .kind-tag { --tone: var(--text-secondary); }
      .kind-tag--expense { --tone: var(--amount-out); }
      .kind-tag--income { --tone: var(--amount-in); }
    `,
  ],
  template: `
    <relay-settings-head icon="shapes" tone="violet" title="Categorías"
      subtitle="Ordenan tus gastos e ingresos en informes y reglas. Las cifras son de los últimos 12 meses.">
      @if (isAdmin()) {
        <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="openMerge()">
          <relay-icon name="layers" />Fusionar
        </button>
        <button type="button" class="button button--primary button--small" (click)="openEditor(null)">
          <relay-icon name="plus" />Nueva categoría
        </button>
      }
    </relay-settings-head>
    @if (!ready()) {
      <relay-settings-skeleton shape="stats:5 block:560" />
    }

    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }
    @if (!isAdmin()) {
      <relay-callout kind="info">Solo los administradores del hogar pueden crear, editar o borrar categorías.</relay-callout>
    }

    <dl class="kv">
      <div class="tone-violet"><dt>Principales</dt><dd>{{ roots().length }}</dd></div>
      <div><dt>Subcategorías</dt><dd>{{ categories().length - roots().length }}</dd></div>
      <div><dt>Con gastos</dt><dd class="amount--expense">{{ count('expense') }}</dd></div>
      <div><dt>Con ingresos</dt><dd class="amount--income">{{ count('income') }}</dd></div>
      <div><dt>Sin movimientos</dt><dd>{{ count('unused') }}</dd></div>
    </dl>

    <section class="card board">
      <div class="toolbar-row">
        <div class="filters" role="group" aria-label="Filtrar categorías">
          @for (option of filters; track option.value) {
            <button type="button" class="filter" [attr.aria-pressed]="filter() === option.value" (click)="filter.set(option.value)">
              {{ option.label }} <b>{{ count(option.value) }}</b>
            </button>
          }
        </div>
        <label class="search">
          <relay-icon name="search" />
          <input type="search" placeholder="Buscar categoría…" aria-label="Buscar categoría" [ngModel]="query()" (ngModelChange)="query.set($event)" />
        </label>
      </div>

      <div class="cat-sections">
        @for (section of sections(); track section.kind) {
          <section class="cat-section" [attr.aria-label]="section.label">
            <h3 class="cat-section-head">{{ section.label }} <b>{{ section.groups.length }}</b></h3>
            <div class="cat-list">
              @for (group of section.groups; track group.root.id) {
                <article class="cat" [style.--cat]="group.root.color || neutral">
                  <div class="cat-row">
                    <span class="avatar" aria-hidden="true"><relay-icon [name]="group.root.icon || 'shapes'" /></span>
                    <span class="cat-name">
                      <strong [title]="group.root.name">{{ group.root.name }}</strong>
                      <small>{{ group.children.length ? subLabel(group.children.length) : 'Sin subcategorías' }}</small>
                    </span>
                    <ng-container *ngTemplateOutlet="figure; context: { $implicit: group.usage, root: true }" />
                    <span class="hover-actions">
                      @if (isAdmin()) {
                        <button type="button" class="mini" title="Añadir subcategoría" [attr.aria-label]="'Añadir subcategoría a ' + group.root.name"
                          (click)="openEditor(null, group.root)"><relay-icon name="plus" /></button>
                        <button type="button" class="mini" title="Editar" [attr.aria-label]="'Editar ' + group.root.name" (click)="openEditor(group.root)">
                          <relay-icon name="pencil-line" />
                        </button>
                        <button type="button" class="mini mini--danger" title="Eliminar" [attr.aria-label]="'Eliminar ' + group.root.name"
                          (click)="startDelete(group.root)"><relay-icon name="trash-2" /></button>
                      }
                    </span>
                  </div>
                  @for (child of group.children; track child.id) {
                    <div class="cat-row cat-row--sub">
                      <span class="branch" aria-hidden="true">
                        <relay-icon name="corner-down-right" class="branch-line" />
                        <span class="avatar avatar--sm"><relay-icon [name]="child.icon || group.root.icon || 'shapes'" /></span>
                      </span>
                      <span class="cat-name"><strong [title]="child.name">{{ child.name }}</strong></span>
                      <ng-container *ngTemplateOutlet="figure; context: { $implicit: usage().get(child.id) ?? null, root: false }" />
                      <span class="hover-actions">
                        @if (isAdmin()) {
                          <button type="button" class="mini" title="Editar" [attr.aria-label]="'Editar ' + child.name" (click)="openEditor(child)">
                            <relay-icon name="pencil-line" />
                          </button>
                          <button type="button" class="mini mini--danger" title="Eliminar" [attr.aria-label]="'Eliminar ' + child.name"
                            (click)="startDelete(child)"><relay-icon name="trash-2" /></button>
                        }
                      </span>
                    </div>
                  }
                </article>
              }
            </div>
          </section>
        } @empty {
          <div class="empty-state">
            <relay-icon [name]="loaded() ? 'search' : 'loader-circle'" [class.spin]="!loaded()" />
            {{ loaded() ? 'Ninguna categoría coincide con el filtro.' : 'Cargando categorías…' }}
          </div>
        }
      </div>

      <ng-template #figure let-usage let-root="root">
        <span class="cat-figure">
          <span class="usage">
            @if (usage && (usage.expense || usage.income)) {
              @if (usage.expense) {
                <strong class="privacy-sensitive">{{ money(usage.expense) }}</strong>{{ usage.income ? '' : ' en gastos' }}
              }
              @if (usage.expense && usage.income) {
                ·
              }
              @if (usage.income) {
                <strong class="privacy-sensitive">{{ money(usage.income) }}</strong> en ingresos
              }
            } @else {
              Sin movimientos
            }
          </span>
          @if (root && usage?.weight) {
            <span class="meter" [title]="weightLabel(usage.weight) + ' de tus gastos'"><span [style.width.%]="usage.weight"></span></span>
          }
        </span>
      </ng-template>
    </section>

    @if (isAdmin()) {
      <section class="card card--soft">
        <relay-card-head icon="refresh-cw" tone="violet" title="Categorías predeterminadas"
          subtitle="Vuelve a crear las categorías de Relay que hayas borrado. No toca las tuyas ni sus movimientos.">
          <button type="button" class="button button--outline button--small" [disabled]="feedback.busy()" (click)="restoreDefaults()">
            {{ confirmRestore() ? '¿Seguro? Pulsa otra vez' : 'Restaurar' }}
          </button>
        </relay-card-head>
      </section>
    }

    @if (editor(); as current) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="current === 'new' ? (parentId() ? 'Nueva subcategoría' : 'Nueva categoría') : 'Editar categoría'"
        [icon]="icon()" [tone]="previewColor()" (closed)="editor.set(null)">
        <section class="dlg-hero" [style.--tone]="previewColor()">
          <span class="avatar avatar--lg" aria-hidden="true"><relay-icon [name]="icon()" /></span>
          <div class="dlg-hero-text">
            <strong>{{ catName().trim() || 'Sin nombre' }}</strong>
            <relay-category-pill [category]="preview()" />
            <small>{{ parentName() ? 'Subcategoría de ' + parentName() : 'Categoría principal' }}</small>
          </div>
        </section>

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="pencil-line" />Datos</h3>
          <label class="form-field">
            <span class="form-field__label">Nombre</span>
            <input class="form-field__input" name="name" required placeholder="Ej. Mascotas" [ngModel]="catName()" (ngModelChange)="catName.set($event)" />
          </label>
          <label class="form-field" [class.form-field--disabled]="hasChildren()">
            <span class="form-field__label">Dentro de</span>
            <select class="form-field__input" name="parent" [ngModel]="parentId()" (ngModelChange)="parentId.set($event)" [disabled]="hasChildren()">
              <option value="">Ninguna (categoría principal)</option>
              @for (category of parentOptions(); track category.id) {
                <option [value]="category.id">{{ category.name }}</option>
              }
            </select>
          </label>
          @if (hasChildren()) {
            <p class="hint">Tiene subcategorías, así que sigue siendo principal.</p>
          }
        </section>

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="palette" />Color</h3>
          @if (parentId()) {
            <p class="hint">Las subcategorías usan el color de su categoría principal.</p>
          } @else {
            <div class="swatch-grid">
              @for (swatch of swatches; track swatch) {
                <button type="button" class="swatch-big" [style.--swatch]="swatch" [attr.aria-pressed]="color() === swatch"
                  [attr.aria-label]="'Color ' + swatch" (click)="color.set(swatch)"></button>
              }
              <label class="custom-color" title="Color personalizado" [style.background-color]="isCustom() ? color() : null">
                @if (!isCustom()) {
                  <relay-icon name="plus" />
                }
                <input type="color" [value]="color()" (input)="color.set($any($event.target).value)" aria-label="Color personalizado" />
              </label>
            </div>
          }
        </section>

        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="sparkles" />Icono</h3>
          <relay-icon-picker [value]="icon()" (valueChange)="icon.set($event)" [tone]="previewColor()" />
        </section>

        @if (current !== 'new') {
          <button dialog-actions type="button" class="button button--outline-danger delete-left" (click)="startDelete(current)">
            <relay-icon name="trash-2" />Eliminar
          </button>
        }
        <button dialog-actions type="button" class="button button--secondary" (click)="editor.set(null)">Cancelar</button>
        <button dialog-actions type="button" class="button button--primary" [disabled]="feedback.busy() || !catName().trim()" (click)="save()">
          <relay-icon name="check" />{{ current === 'new' ? 'Crear' : 'Guardar cambios' }}
        </button>
      </relay-catalog-dialog>
    }

    @if (deleting(); as category) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Eliminar categoría" icon="trash-2" tone="var(--color-red-500)" (closed)="deleting.set(null)">
        <section class="dlg-hero" [style.--tone]="category.color || neutral">
          <span class="avatar avatar--lg" aria-hidden="true"><relay-icon [name]="category.icon || 'shapes'" /></span>
          <div class="dlg-hero-text">
            <strong>{{ category.name }}</strong>
            <small>{{ category.subcategories_count ? category.subcategories_count + ' subcategorías' : category.parent ? 'Subcategoría de ' + category.parent.name : 'Categoría principal' }}</small>
          </div>
        </section>
        <section class="txd-card">
          <p class="danger-text">
            Sus movimientos y pagos programados pueden pasar a otra categoría; si no eliges ninguna, se quedarán sin categoría.
            @if (category.subcategories_count) {
              Sus subcategorías pasarán a ser principales.
            }
          </p>
          <label class="form-field">
            <span class="form-field__label">Pasar los movimientos a</span>
            <select class="form-field__input" [ngModel]="replacement()" (ngModelChange)="replacement.set($event)">
              <option value="">Dejar sin categoría</option>
              @for (option of ordered(); track option.id) {
                @if (option.id !== category.id && option.parent?.id !== category.id) {
                  <option [value]="option.id">{{ option.parent ? option.parent.name + ' › ' : '' }}{{ option.name }}</option>
                }
              }
            </select>
          </label>
        </section>
        <button dialog-actions type="button" class="button button--secondary" (click)="deleting.set(null)">Cancelar</button>
        <button dialog-actions type="button" class="button button--danger" [disabled]="feedback.busy()" (click)="confirmDelete(category)">
          <relay-icon name="trash-2" />Eliminar
        </button>
      </relay-catalog-dialog>
    }

    @if (merging()) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" eyebrow="Fusionar categorías" icon="layers" tone="var(--color-violet-500)" [wide]="true" (closed)="merging.set(false)">
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="arrow-down-right" />Destino</h3>
          <p class="hint">Los movimientos y subcategorías de las seleccionadas pasan al destino, y las seleccionadas se borran.</p>
          <label class="form-field">
            <span class="form-field__label">Fusionar en</span>
            <select class="form-field__input" [ngModel]="mergeTarget()" (ngModelChange)="mergeTarget.set($event)">
              <option value="">Elige la categoría destino…</option>
              @for (category of ordered(); track category.id) {
                <option [value]="category.id">{{ category.parent ? category.parent.name + ' › ' : '' }}{{ category.name }}</option>
              }
            </select>
          </label>
        </section>
        <section class="txd-card">
          <h3 class="txd-card-title"><relay-icon name="list-checks" />Categorías que desaparecen ({{ sourceCount() }})</h3>
          <div class="check-grid" role="group" aria-label="Categorías a fusionar">
            @for (category of ordered(); track category.id) {
              @if (category.id !== mergeTarget()) {
                <label class="check-item">
                  <input type="checkbox" [checked]="mergeSources().has(category.id)" (change)="toggleSource(category.id)" />
                  <relay-category-pill [category]="category" />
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
export class CategoriesSection {
  private readonly api = inject(SettingsApi);
  private readonly tx = inject(Transactions);
  private readonly session = inject(Session);
  private readonly usageApi = inject(CatalogUsage);
  protected readonly feedback = new Feedback();
  protected readonly neutral = NEUTRAL;
  protected readonly categories = signal<SettingsCategory[]>([]);
  protected readonly loaded = signal(false);
  protected readonly usage = signal<Map<string, Usage>>(new Map());
  protected readonly usageLoaded = signal(false);
  /** List and usage figures both settled: the section shows its content at once. */
  protected readonly ready = computed(() => this.feedback.ready() && this.usageLoaded());
  private currency = 'EUR';
  protected readonly editor = signal<SettingsCategory | 'new' | null>(null);
  protected readonly deleting = signal<SettingsCategory | null>(null);
  protected readonly replacement = signal('');
  protected readonly merging = signal(false);
  protected readonly mergeTarget = signal('');
  protected readonly mergeSources = signal(new Set<string>());
  protected readonly confirmRestore = signal(false);
  protected readonly filter = signal<CategoryFilter>('all');
  protected readonly filters: { value: CategoryFilter; label: string }[] = [
    { value: 'all', label: 'Todas' },
    { value: 'expense', label: 'Gastos' },
    { value: 'income', label: 'Ingresos' },
    { value: 'unused', label: 'Sin movimientos' },
  ];
  protected readonly query = signal('');
  protected readonly color = signal(SWATCHES[0]);
  protected readonly icon = signal('shapes');
  protected readonly swatches = SWATCHES;
  protected readonly catName = signal('');
  protected readonly parentId = signal('');

  protected readonly isAdmin = computed(() => ['admin', 'super_admin'].includes(this.session.user()?.role ?? ''));
  protected readonly roots = computed(() => this.categories().filter((category) => !category.parent));
  /** Roots first, each followed by its subcategories. */
  protected readonly ordered = computed(() =>
    this.roots().flatMap((root) => [root, ...this.categories().filter((category) => category.parent?.id === root.id)]),
  );
  protected readonly groups = computed<CategoryGroup[]>(() => {
    const all = this.categories();
    const usage = this.usage();
    const groups = this.roots().map((root) => {
      const rootUsage = usage.get(root.id) ?? null;
      const kind: CategoryGroup['kind'] = !rootUsage ? 'unused' : rootUsage.expense >= rootUsage.income ? 'expense' : 'income';
      return { root, children: all.filter((category) => category.parent?.id === root.id), usage: rootUsage, kind };
    });
    // Subcategories whose parent is not listed still show, on their own.
    const listed = new Set(groups.flatMap((group) => [group.root.id, ...group.children.map((child) => child.id)]));
    for (const category of all) {
      if (!listed.has(category.id)) groups.push({ root: category, children: [], usage: null, kind: 'unused' });
    }
    return groups.sort((a, b) => {
      const amount = (group: CategoryGroup) => (group.usage ? group.usage.expense + group.usage.income : -1);
      return amount(b) - amount(a) || a.root.name.localeCompare(b.root.name, 'es');
    });
  });
  protected readonly visible = computed(() => {
    const term = this.query().trim().toLocaleLowerCase('es');
    const filter = this.filter();
    return this.groups().filter((group) => {
      if (!this.matches(group, filter)) return false;
      if (!term) return true;
      return [group.root, ...group.children].some((category) => category.name.toLocaleLowerCase('es').includes(term));
    });
  });
  /** Visible categories by what they move: expenses, income, then the unused ones. */
  protected readonly sections = computed(() => {
    const visible = this.visible();
    const kinds: { kind: CategoryGroup['kind']; label: string }[] = [
      { kind: 'expense', label: 'Gastos' },
      { kind: 'income', label: 'Ingresos' },
      { kind: 'unused', label: 'Sin movimientos en 12 meses' },
    ];
    return kinds
      .map((entry) => ({ ...entry, groups: visible.filter((group) => group.kind === entry.kind) }))
      .filter((entry) => entry.groups.length);
  });
  protected readonly hasChildren = computed(() => {
    const current = this.editor();
    return current !== null && current !== 'new' && current.subcategories_count > 0;
  });
  protected readonly parentOptions = computed(() => {
    const current = this.editor();
    const id = current && current !== 'new' ? current.id : null;
    return this.roots().filter((category) => category.id !== id);
  });
  protected readonly sourceCount = computed(() => [...this.mergeSources()].filter((id) => id !== this.mergeTarget()).length);
  protected readonly parentName = computed(() => this.categories().find((category) => category.id === this.parentId())?.name ?? '');
  /** Subcategories take their parent's colour. */
  protected readonly previewColor = computed(() => {
    const parent = this.categories().find((category) => category.id === this.parentId());
    return parent ? parent.color || NEUTRAL : this.color();
  });
  protected readonly isCustom = computed(() => !SWATCHES.includes(this.color()));
  protected readonly preview = computed(() => ({
    id: 'preview',
    name: this.catName().trim() || 'Vista previa',
    color: this.previewColor(),
    icon: this.icon(),
  }));

  constructor() {
    void this.load().finally(() => this.feedback.ready.set(true));
    void this.loadUsage();
  }

  protected count(filter: CategoryFilter): number {
    return this.groups().filter((group) => this.matches(group, filter)).length;
  }

  protected money(cents: number): string {
    return formatMoney(cents, this.currency);
  }

  protected subLabel(count: number): string {
    return count === 1 ? '1 subcategoría' : `${count} subcategorías`;
  }

  protected weightLabel(weight: number): string {
    return `${weight.toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
  }

  protected openEditor(category: SettingsCategory | null, parent?: SettingsCategory): void {
    this.merging.set(false);
    this.deleting.set(null);
    this.editor.set(category ?? 'new');
    this.catName.set(category?.name ?? '');
    this.parentId.set(category?.parent?.id ?? parent?.id ?? '');
    this.color.set(category?.color && HEX.test(category.color) ? category.color : (parent?.color ?? SWATCHES[0]));
    this.icon.set(category?.icon || parent?.icon || 'shapes');
  }

  protected async save(): Promise<void> {
    const current = this.editor();
    const name = this.catName().trim();
    if (!current || !name) return;
    const color = this.parentId() ? this.previewColor() : this.color();
    const changes = { name, color, icon: this.icon(), parent_id: this.parentId() || null };
    const ok = await this.feedback.run(current === 'new' ? `Categoría «${name}» creada` : 'Categoría guardada', async () => {
      if (current === 'new') await this.api.createCategory(changes);
      else await this.api.updateCategory(current.id, this.hasChildren() ? { name, color, icon: changes.icon } : changes);
      await this.load();
    });
    if (ok) this.editor.set(null);
  }

  protected startDelete(category: SettingsCategory): void {
    this.editor.set(null);
    this.replacement.set('');
    this.deleting.set(category);
  }

  protected async confirmDelete(category: SettingsCategory): Promise<void> {
    const ok = await this.feedback.run(`Categoría «${category.name}» eliminada`, async () => {
      await this.api.deleteCategory(category.id, this.replacement() || null);
      this.usageApi.invalidate();
      await Promise.all([this.load(), this.loadUsage()]);
    });
    if (ok) this.deleting.set(null);
  }

  protected openMerge(): void {
    this.editor.set(null);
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
      const result = await this.api.mergeCategories(this.mergeTarget(), sources);
      this.feedback.flash(`${result.merged_count} categorías fusionadas`);
      this.usageApi.invalidate();
      await Promise.all([this.load(), this.loadUsage()]);
    });
    if (ok) this.merging.set(false);
  }

  protected async restoreDefaults(): Promise<void> {
    if (!this.confirmRestore()) {
      this.confirmRestore.set(true);
      setTimeout(() => this.confirmRestore.set(false), 4000);
      return;
    }
    this.confirmRestore.set(false);
    await this.feedback.run(null, async () => {
      const result = await this.api.restoreDefaultCategories();
      this.feedback.flash(
        result.created_count ? `${result.created_count} categorías predeterminadas restauradas` : 'Ya tenías todas las categorías predeterminadas',
      );
      await this.load();
    });
  }

  private matches(group: CategoryGroup, filter: CategoryFilter): boolean {
    if (filter === 'all') return true;
    if (filter === 'unused') return group.kind === 'unused';
    return !!group.usage && (filter === 'expense' ? group.usage.expense > 0 : group.usage.income > 0);
  }

  private async loadUsage(): Promise<void> {
    try {
      const result = await this.usageApi.load('category');
      this.currency = result.currency;
      this.usage.set(result.usage);
    } catch {
      /* figures are optional context */
    } finally {
      this.usageLoaded.set(true);
    }
  }

  private async load(): Promise<void> {
    await this.feedback.run(null, async () => {
      const categories = await this.api.categories();
      this.categories.set(sortByName(categories));
      // Keep the transaction pickers in sync with the new list.
      this.tx.categories.set(this.categories());
      this.loaded.set(true);
    });
  }
}
