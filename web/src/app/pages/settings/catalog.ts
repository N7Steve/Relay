import { NgTemplateOutlet } from '@angular/common';
import { Component, Injectable, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../../core/api';
import { formatMoney, isoDate, minorUnits } from '../../core/format';
import { toCents } from '../../core/planning';
import { Session } from '../../core/session';
import {
  type MerchantChanges,
  type SettingsCategory,
  type SettingsMerchant,
  SettingsApi,
  type SettingsTag,
} from '../../core/settings';
import { Transactions } from '../../core/transactions';
import { merchantTone } from '../../shared/category-picker';
import { Icon } from '../../shared/icon';
import { LUCIDE } from '../../shared/lucide.generated';
import { CategoryPill, TagPill } from '../../shared/pills';
import { CatalogDialog } from './catalog-dialog';
import { Feedback, SECTION_STYLES, SWATCHES } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

/** Icons shown first in the picker; the search covers every available icon. */
const FEATURED_ICONS = [
  'shapes', 'shopping-cart', 'shopping-bag', 'utensils', 'coffee', 'car', 'bus', 'train', 'plane', 'fuel', 'house',
  'lightbulb', 'zap', 'droplet', 'wifi', 'phone', 'heart-pulse', 'pill', 'dumbbell', 'graduation-cap', 'book', 'baby',
  'dog', 'paw-print', 'gift', 'shirt', 'scissors', 'film', 'music', 'gamepad-2', 'ticket', 'briefcase', 'banknote',
  'piggy-bank', 'trending-up', 'landmark', 'receipt', 'credit-card', 'wallet', 'hand-coins', 'building', 'wrench',
  'hammer', 'tree-palm', 'sparkles', 'tag',
].filter((name) => name in LUCIDE);

const HEX = /^#[0-9a-fA-F]{6}$/;
const NEUTRAL = '#737373';

// ── Usage over the last 12 months (reports), to give each item some context ──

export interface Usage {
  expense: number;
  income: number;
  count: number | null;
  /** Share of the family's expenses (categories) or of the biggest item (tags, merchants), 0–100. */
  weight: number;
}

interface ReportRow {
  category_id?: string | null;
  tag_id?: string | null;
  merchant_id?: string | null;
  amount: string;
  weight?: string | number;
  transactions_count?: number;
  /** Category report only: the row's subcategories (gross amounts). */
  subcategories?: { category_id: string; amount: string }[];
}

interface ReportBody {
  currency: string;
  expenses: ReportRow[];
  income: ReportRow[];
}

/** Adds up a report's expense and income rows by id. */
export function usageMap(report: ReportBody, key: 'category_id' | 'tag_id' | 'merchant_id'): Map<string, Usage> {
  const units = minorUnits(report.currency);
  const map = new Map<string, Usage>();
  const add = (row: ReportRow, side: 'expense' | 'income') => {
    const id = row[key];
    if (!id) return;
    const usage = map.get(id) ?? { expense: 0, income: 0, count: null, weight: 0 };
    usage[side] += toCents(row.amount, units);
    if (row.transactions_count !== undefined) usage.count = (usage.count ?? 0) + row.transactions_count;
    if (side === 'expense' && row.weight !== undefined) usage.weight = Number(row.weight);
    map.set(id, usage);
    for (const sub of row.subcategories ?? []) {
      const child = map.get(sub.category_id) ?? { expense: 0, income: 0, count: null, weight: 0 };
      child[side] += toCents(sub.amount, units);
      map.set(sub.category_id, child);
    }
  };
  for (const row of report.expenses) add(row, 'expense');
  for (const row of report.income) add(row, 'income');
  if (key !== 'category_id') {
    const max = Math.max(1, ...[...map.values()].map((usage) => usage.expense + usage.income));
    for (const usage of map.values()) usage.weight = ((usage.expense + usage.income) / max) * 100;
  }
  return map;
}

@Injectable({ providedIn: 'root' })
export class CatalogUsage {
  private readonly api = inject(Api);
  private readonly cache = new Map<string, Promise<{ currency: string; usage: Map<string, Usage> }>>();

  load(kind: 'category' | 'tag' | 'merchant'): Promise<{ currency: string; usage: Map<string, Usage> }> {
    let pending = this.cache.get(kind);
    if (!pending) {
      const end = new Date();
      const start = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate() + 1);
      const range = { start_date: isoDate(start), end_date: isoDate(end) };
      const operation = { category: 'get_category_report', tag: 'get_tag_report', merchant: 'get_merchant_report' }[kind];
      const args = kind === 'category' ? range : { ...range, limit: 100 };
      pending = this.api.action<ReportBody>(operation, args).then((report) => ({
        currency: report.currency,
        usage: usageMap(report, `${kind}_id` as 'category_id' | 'tag_id' | 'merchant_id'),
      }));
      pending.catch(() => this.cache.delete(kind));
      this.cache.set(kind, pending);
    }
    return pending;
  }

  /** Changes (merge, delete) move movements around: drop cached figures. */
  invalidate(): void {
    this.cache.clear();
  }
}

/** Styles shared by the three catalog sections (component styles only). */
const CATALOG_STYLES = `
  .board { gap: 14px; }
  .toolbar-row { display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .toolbar-row .search { flex: 1 1 220px; max-width: 360px; }
  .filters { display: flex; gap: 6px; flex-wrap: wrap; }
  .filter { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border: 1px solid var(--border-secondary); border-radius: 999px;
    font-size: 13px; font-weight: var(--font-weight-medium); color: var(--text-secondary); background-color: transparent; cursor: pointer; }
  .filter b { font-weight: var(--font-weight-semibold); color: var(--text-subdued); }
  .filter[aria-pressed='true'] { color: var(--tone); border-color: color-mix(in oklab, var(--tone) 45%, transparent);
    background-color: color-mix(in oklab, var(--tone) 10%, transparent); }
  .filter[aria-pressed='true'] b { color: inherit; }
  .avatar { display: grid; place-items: center; flex-shrink: 0; width: 40px; height: 40px; border-radius: 999px; font-size: 19px;
    color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent);
    border: 1px solid color-mix(in oklab, var(--tone) 16%, transparent); }
  .avatar--lg { width: 56px; height: 56px; border-radius: 18px; font-size: 26px; }
  .hover-actions { display: flex; gap: 2px; opacity: 0; transition: opacity 120ms ease; }
  :is(.tile, .cat-row):hover .hover-actions, :is(.tile, .cat-row):focus-within .hover-actions { opacity: 1; }
  @media (hover: none) { .hover-actions { opacity: 1; } }
  .mini { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 8px; font-size: 15px;
    color: var(--text-secondary); background-color: transparent; cursor: pointer; }
  .mini:hover { color: var(--text-primary); background-color: var(--color-container-hover); }
  .mini--danger:hover { color: var(--color-red-500); background-color: color-mix(in oklab, var(--color-red-500) 10%, transparent); }
  .meter { display: block; height: 4px; overflow: hidden; border-radius: 999px; background-color: var(--color-surface-inset); }
  .meter > span { display: block; height: 100%; border-radius: inherit; background-color: var(--tone); }
  .usage { font-size: 12.5px; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
  .usage strong { color: var(--text-primary); font-weight: var(--font-weight-semibold); }
  .empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 28px 12px; text-align: center; color: var(--text-secondary); }
  .empty-state relay-icon { font-size: 26px; color: var(--text-subdued); }
  /* Dialog content (txd look) */
  .dlg-hero { display: flex; align-items: center; gap: 16px; padding: 18px; border-radius: 16px;
    border: 1px solid color-mix(in oklab, var(--tone) 18%, transparent);
    background-color: color-mix(in oklab, var(--tone) 7%, var(--color-container));
    background-image: radial-gradient(120% 90% at 100% 0%, color-mix(in oklab, var(--tone) 16%, transparent), transparent 60%); }
  .dlg-hero-text { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .dlg-hero-text strong { font-size: 18px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dlg-hero-text small { font-size: 12.5px; color: var(--text-secondary); }
  .swatch-grid { display: grid; grid-template-columns: repeat(auto-fill, 30px); gap: 8px; align-items: center; }
  .swatch-big { width: 30px; height: 30px; padding: 0; border: 0; border-radius: 10px; cursor: pointer; background-color: var(--swatch);
    box-shadow: inset 0 0 0 1px color-mix(in oklab, black 12%, transparent); transition: transform 100ms ease; }
  .swatch-big:hover { transform: scale(1.08); }
  .swatch-big[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--color-container), 0 0 0 4px var(--swatch); }
  .custom-color { position: relative; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 10px; overflow: hidden;
    color: var(--text-secondary); background-color: var(--color-container); box-shadow: inset 0 0 0 1px var(--border-secondary); cursor: pointer; }
  .custom-color input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
  .hint { font-size: 12.5px; color: var(--text-secondary); }
  .check-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 6px; max-height: 280px; overflow-y: auto; }
  .check-item { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 6px 8px; border-radius: 10px; cursor: pointer;
    background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
  .check-item:has(input:checked) { box-shadow: 0 0 0 2px var(--color-indigo-500); }
  .check-item input { accent-color: var(--color-indigo-500); flex-shrink: 0; }
  .danger-text { font-size: 13.5px; line-height: 1.5; }
  .delete-left { margin-right: auto; }
  .txd-card .form-field { background-color: var(--color-container); }
`;

function sortByName<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

// ── Categories ─────────────────────────────────────────────────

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
  imports: [FormsModule, NgTemplateOutlet, Icon, CategoryPill, SettingsHead, CardHead, Callout, CatalogDialog, SettingsSkeleton],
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
      .icons { display: grid; grid-template-columns: repeat(auto-fill, minmax(38px, 1fr)); gap: 6px; max-height: 200px; overflow-y: auto; padding: 2px; }
      .icon-choice { display: grid; place-items: center; height: 38px; border: 0; border-radius: 10px; cursor: pointer; font-size: 18px;
        color: var(--text-secondary); background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
      .icon-choice:hover { color: var(--text-primary); }
      .icon-choice[aria-pressed='true'] { color: var(--pick); background-color: color-mix(in oklab, var(--pick) 14%, var(--color-container));
        box-shadow: 0 0 0 2px var(--pick); }
    `,
  ],
  template: `
    <relay-settings-head icon="shapes" tone="violet" title="Categorías"
      subtitle="Ordenan tus gastos e ingresos en informes, presupuestos y reglas. Las cifras son de los últimos 12 meses.">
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
          <label class="search">
            <relay-icon name="search" />
            <input type="search" name="icon-search" placeholder="Buscar icono en inglés (car, home, gift…)" aria-label="Buscar icono"
              [ngModel]="iconQuery()" (ngModelChange)="iconQuery.set($event)" />
          </label>
          <div class="icons" [style.--pick]="previewColor()">
            @for (choice of iconChoices(); track choice) {
              <button type="button" class="icon-choice" [attr.aria-pressed]="icon() === choice" [attr.aria-label]="choice" [title]="choice"
                (click)="icon.set(choice)"><relay-icon [name]="choice" /></button>
            } @empty {
              <p class="hint">Ningún icono coincide.</p>
            }
          </div>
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
          <p class="hint">Los movimientos, presupuestos y subcategorías de las seleccionadas pasan al destino, y las seleccionadas se borran.</p>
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
  protected readonly iconQuery = signal('');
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
  protected readonly iconChoices = computed(() => {
    const term = this.iconQuery().trim().toLowerCase();
    if (!term) return FEATURED_ICONS.includes(this.icon()) ? FEATURED_ICONS : [this.icon(), ...FEATURED_ICONS];
    return Object.keys(LUCIDE)
      .filter((name) => name.includes(term))
      .slice(0, 120);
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
    this.iconQuery.set('');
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

// ── Tags ───────────────────────────────────────────────────────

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

// ── Merchants ──────────────────────────────────────────────────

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
              @if (merchant.logo_url && !broken().has(merchant.id)) {
                <img [src]="merchant.logo_url" alt="" width="44" height="44" loading="lazy" (error)="markBroken(merchant.id)" />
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
    void this.load().finally(() => this.feedback.ready.set(true));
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

  protected markBroken(id: string): void {
    this.broken.update((ids) => new Set(ids).add(id));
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
    await this.feedback.run(null, async () => {
      const merchants = await this.api.merchants();
      this.merchants.set(sortByName(merchants));
      // The transaction merchant picker reads the same list.
      this.tx.merchants.set(this.merchants().map((merchant) => ({ id: merchant.id, name: merchant.name, logo_url: merchant.logo_url })));
      this.loaded.set(true);
    });
  }
}
