import { Component, computed, inject, input, model, signal } from '@angular/core';
import { CATEGORY_ICON_SUGGESTIONS, FALLBACK_ICON, IconLibrary, LibIcon } from './icon-library';
import { searchIcons } from './icon-search';

/**
 * Inline icon chooser over the whole library: suggestions first, then a search in Spanish or
 * English with paged results. Bind the chosen name with `[(value)]`.
 */
@Component({
  selector: 'relay-icon-picker',
  imports: [LibIcon],
  host: { class: 'icon-picker' },
  styles: [
    `
      :host { display: grid; gap: 10px; min-width: 0; }
      .ip-scroll { display: grid; gap: 8px; max-height: 320px; overflow-y: auto; padding: 2px; }
      .ip-label { margin: 0; font-size: 12px; font-weight: var(--font-weight-medium); color: var(--text-secondary); }
      .ip-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(38px, 1fr)); gap: 6px; }
      .ip-cell { display: grid; place-items: center; height: 38px; border: 0; border-radius: 10px; cursor: pointer;
        color: var(--text-secondary); background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
      .ip-cell:hover { color: var(--text-primary); }
      .ip-cell[aria-pressed='true'] { color: var(--pick, var(--text-primary));
        background-color: color-mix(in oklab, var(--pick, var(--text-primary)) 14%, var(--color-container));
        box-shadow: 0 0 0 2px var(--pick, var(--text-primary)); }
      span.ip-cell { cursor: default; box-shadow: none; }
      .ip-more { justify-self: center; }
      .hint { margin: 0; }
    `,
  ],
  template: `
    <label class="search">
      <relay-lib-icon name="search" />
      <input type="search" name="icon-search" autocomplete="off" aria-label="Buscar icono"
        placeholder="Busca en español o inglés: supermercado, coche, mascota…"
        [value]="query()" (input)="setQuery($any($event.target).value)" />
    </label>
    <div class="ip-scroll" [style.--pick]="tone()">
      @if (!query()) {
        <p class="ip-label">Sugeridos</p>
        <div class="ip-grid">
          @for (name of suggestions(); track name) {
            <button type="button" class="ip-cell" [attr.aria-pressed]="value() === name" [attr.aria-label]="name" [title]="name"
              (click)="value.set(name)"><relay-lib-icon [name]="name" /></button>
          }
        </div>
      }
      @if (library.loaded()) {
        <p class="ip-label">{{ query() ? resultsLabel() : 'Todos · ' + results().length }}</p>
        <div class="ip-grid">
          @for (name of visible(); track name) {
            <button type="button" class="ip-cell" [attr.aria-pressed]="value() === name" [attr.aria-label]="name" [title]="name"
              (click)="value.set(name)"><relay-lib-icon [name]="name" /></button>
          } @empty {
            <p class="hint">Ningún icono coincide. Prueba con otra palabra.</p>
          }
        </div>
        @if (results().length > visible().length) {
          <button type="button" class="button button--secondary button--small ip-more" (click)="limit.set(limit() + page)">
            Mostrar más
          </button>
        }
      } @else if (library.failed()) {
        <p class="hint">No se pudo cargar la biblioteca de iconos; puedes elegir entre los sugeridos.</p>
      } @else {
        <p class="ip-label">Cargando iconos…</p>
        <div class="ip-grid" aria-busy="true">
          @for (cell of placeholders; track $index) {
            <span class="ip-cell skeleton"></span>
          }
        </div>
      }
    </div>
  `,
})
export class IconPicker {
  /** The chosen icon name. */
  readonly value = model<string>(FALLBACK_ICON);
  /** Shown first while the search is empty. */
  readonly suggested = input<readonly string[]>(CATEGORY_ICON_SUGGESTIONS);
  /** Accent colour of the chosen icon. */
  readonly tone = input<string | null>(null);
  protected readonly library = inject(IconLibrary);
  protected readonly page = 120;
  protected readonly placeholders = Array.from({ length: 24 });
  protected readonly query = signal('');
  protected readonly limit = signal(this.page);
  protected readonly suggestions = computed(() => {
    const value = this.value();
    const suggested = this.suggested();
    return !value || suggested.includes(value) ? suggested : [value, ...suggested];
  });
  protected readonly results = computed(() => {
    const data = this.library.loaded();
    return data ? searchIcons(data.names, data.tags, this.query()) : [];
  });
  protected readonly visible = computed(() => this.results().slice(0, this.limit()));
  protected readonly resultsLabel = computed(() => {
    const count = this.results().length;
    return count === 1 ? '1 resultado' : `${count} resultados`;
  });

  constructor() {
    void this.library.load();
  }

  protected setQuery(query: string): void {
    this.query.set(query);
    this.limit.set(this.page);
  }
}
