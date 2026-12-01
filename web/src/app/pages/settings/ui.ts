import { Component, booleanAttribute, computed, input, model } from '@angular/core';
import { Icon } from '../../shared/icon';

/** Accent hues used across settings. Each section and card picks one to stand apart. */
export type Tone = 'indigo' | 'violet' | 'blue' | 'green' | 'orange' | 'red' | 'yellow' | 'gray';

export function toneVar(tone: Tone): string {
  return tone === 'gray' ? 'var(--text-secondary)' : `var(--color-${tone}-500)`;
}

/**
 * Section header: a tinted icon tile, a large title and a one-line summary,
 * with actions projected on the right.
 *
 *   <relay-settings-head icon="tags" tone="orange" title="Etiquetas" subtitle="…">
 *     <button class="button button--primary">…</button>
 *   </relay-settings-head>
 */
@Component({
  selector: 'relay-settings-head',
  imports: [Icon],
  host: { class: 'settings-head', '[style.--tone]': 'color()' },
  styles: `
    :host { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; padding-bottom: 4px; }
    .tile {
      display: grid; place-items: center; flex-shrink: 0; width: 48px; height: 48px; border-radius: 14px; font-size: 22px;
      color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, var(--color-container));
      box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 24%, transparent);
    }
    .text { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 220px; }
    h2 { font-size: 22px; font-weight: var(--font-weight-semibold); letter-spacing: -0.015em; line-height: 1.2; }
    p { font-size: 13.5px; color: var(--text-secondary); max-width: 68ch; }
    .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  `,
  template: `
    <span class="tile" aria-hidden="true"><relay-icon [name]="icon()" /></span>
    <div class="text">
      <h2>{{ title() }}</h2>
      @if (subtitle()) {
        <p>{{ subtitle() }}</p>
      }
    </div>
    <div class="actions"><ng-content /></div>
  `,
})
export class SettingsHead {
  readonly icon = input.required<string>();
  readonly title = input.required<string>();
  readonly subtitle = input<string>('');
  readonly tone = input<Tone>('indigo');
  protected readonly color = computed(() => toneVar(this.tone()));
}

/**
 * Card header: the title of a card, never one of its rows. A small glyph
 * (no tile, so it cannot be mistaken for a `.set-row`) centred on the
 * semibold title and its hint, actions on the right. Put it first inside a `.card`; with
 * `divided` it becomes a tinted header band separated from the card's rows.
 * With `collapsible` it folds the card: bind `[(open)]` and render the body
 * only while it is open (the whole header toggles it).
 */
@Component({
  selector: 'relay-card-head',
  imports: [Icon],
  host: {
    class: 'card-head',
    '[class.card-head--divided]': 'divided()',
    '[class.card-head--closed]': 'collapsible() && !open()',
    '[style.--tone]': 'color()',
  },
  styles: `
    :host { display: flex; align-items: center; column-gap: 12px; row-gap: 10px; flex-wrap: wrap; min-height: 32px; }
    :host(.card-head--divided) {
      margin: -16px -16px 0; padding: 12px 16px; border-bottom: 1px solid var(--border-primary);
      border-radius: var(--radius-xl) var(--radius-xl) 0 0; background-color: color-mix(in oklab, var(--color-surface-inset) 60%, transparent);
    }
    /* A card that is only its header: no band below it. */
    :host(.card-head--divided:last-child) { margin-bottom: -16px; border-bottom: 0; border-radius: var(--radius-xl); }
    .title { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 200px; }
    .text { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
    h3 { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; line-height: 1.3; }
    .glyph { flex-shrink: 0; width: 18px; height: 18px; color: var(--tone); }
    small { font-size: 12.5px; line-height: 1.4; color: var(--text-secondary); }
    .count { padding: 1px 7px; border-radius: 999px; font-size: 11.5px; font-weight: var(--font-weight-medium);
      color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
    .actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    :host(.card-head--closed) { margin-bottom: -16px; border-bottom: 0; border-radius: var(--radius-xl); }
    .text--toggle { cursor: pointer; user-select: none; }
    .fold { margin-right: -6px; }
    .fold relay-icon { transition: transform 160ms ease; }
    .fold[aria-expanded='true'] relay-icon { transform: rotate(180deg); }
  `,
  template: `
    <div class="title" [class.text--toggle]="collapsible()" (click)="collapsible() && toggle()">
      @if (icon()) {
        <relay-icon class="glyph" [name]="icon()!" />
      }
      <div class="text">
        <h3>
          <span>{{ title() }}</span>
          @if (count() !== null) {
            <span class="count">{{ count() }}</span>
          }
        </h3>
        @if (subtitle()) {
          <small>{{ subtitle() }}</small>
        }
      </div>
    </div>
    <div class="actions">
      <ng-content />
      @if (collapsible()) {
        <button type="button" class="icon-button fold" [attr.aria-expanded]="open()" [attr.aria-label]="(open() ? 'Ocultar ' : 'Mostrar ') + title()"
          (click)="toggle()"><relay-icon name="chevron-down" /></button>
      }
    </div>
  `,
})
export class CardHead {
  readonly icon = input<string | null>(null);
  readonly title = input.required<string>();
  readonly subtitle = input<string>('');
  readonly tone = input<Tone>('gray');
  readonly count = input<number | string | null>(null);
  readonly divided = input(false, { transform: booleanAttribute });
  readonly collapsible = input(false, { transform: booleanAttribute });
  readonly open = model(true);
  protected readonly color = computed(() => toneVar(this.tone()));

  protected toggle(): void {
    this.open.update((open) => !open);
  }
}

/**
 * Coloured note with an icon: info, success, warning or danger. With `toast`
 * it floats over the page (bottom right) instead of taking room in the flow,
 * so transient confirmations never push the content around.
 */
@Component({
  selector: 'relay-callout',
  imports: [Icon],
  host: {
    class: 'callout',
    '[class.callout--toast]': 'toast()',
    '[attr.role]': "toast() ? 'status' : 'note'",
    '[style.--tone]': 'color()',
  },
  styles: `
    :host { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 10px; font-size: 13px; line-height: 1.45;
      color: var(--text-primary); background-color: color-mix(in oklab, var(--tone) 10%, transparent);
      box-shadow: inset 3px 0 0 var(--tone); }
    :host(.callout--toast) { position: fixed; z-index: 60; right: 24px; bottom: 24px; width: max-content; max-width: min(420px, calc(100vw - 32px));
      padding: 12px 14px; background-color: var(--color-container);
      background-image: linear-gradient(color-mix(in oklab, var(--tone) 10%, transparent), color-mix(in oklab, var(--tone) 10%, transparent));
      box-shadow: inset 3px 0 0 var(--tone), var(--shadow-border-xs), var(--shadow-lg); }
    @media (max-width: 640px) { :host(.callout--toast) { right: 16px; left: 16px; bottom: 16px; width: auto; max-width: none; } }
    @media (prefers-reduced-motion: no-preference) { :host(.callout--toast) { animation: callout-toast-in 160ms ease-out both; } }
    @keyframes callout-toast-in { from { opacity: 0; } }
    relay-icon { flex-shrink: 0; margin-top: 1px; font-size: 16px; color: var(--tone); }
    div { flex: 1; min-width: 0; }
  `,
  template: `<relay-icon [name]="iconName()" /><div><ng-content /></div>`,
})
export class Callout {
  readonly kind = input<'info' | 'success' | 'warning' | 'danger'>('info');
  readonly icon = input<string | null>(null);
  readonly toast = input(false, { transform: booleanAttribute });
  protected readonly color = computed(
    () => ({ info: 'var(--color-blue-500)', success: 'var(--color-green-500)', warning: 'var(--color-orange-500)', danger: 'var(--color-red-500)' })[this.kind()],
  );
  protected readonly iconName = computed(
    () => this.icon() ?? { info: 'info', success: 'circle-check', warning: 'triangle-alert', danger: 'circle-alert' }[this.kind()],
  );
}

/** One block of a {@link SettingsSkeleton}: see its `shape` input. */
export interface SkeletonBlock {
  kind: 'tiles' | 'stats' | 'hero' | 'label' | 'card' | 'form' | 'toolbar' | 'block';
  n: number;
  head: boolean;
}

const SKELETON_KINDS = new Set<string>(['tiles', 'stats', 'hero', 'label', 'card', 'form', 'toolbar', 'block']);

/** Parses `"tiles:4 label card:3 card-:2"`; a trailing `-` drops the card header. */
export function skeletonBlocks(shape: string): SkeletonBlock[] {
  return shape
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      const [rawKind, rawCount] = token.split(':');
      const kind = rawKind.replace(/-$/, '');
      const n = Number.parseInt(rawCount ?? '', 10);
      return {
        kind: (SKELETON_KINDS.has(kind) ? kind : 'card') as SkeletonBlock['kind'],
        n: Number.isFinite(n) && n > 0 ? n : 1,
        head: !rawKind.endsWith('-'),
      };
    });
}

/**
 * Placeholder for a settings section while its first load is in flight. It
 * mirrors the section's layout (status tiles, group labels, cards with rows,
 * forms) so the page keeps its shape; the section then reveals its content in
 * one step once every initial request has settled, instead of growing piece
 * by piece. Pair it with `[class.is-loading]` on the section host (see
 * SECTION_STYLES), which hides everything but the header meanwhile.
 *
 *   <relay-settings-skeleton shape="tiles:4 label card:2 card:3" />
 *
 * Blocks: `tiles:N` status cards · `stats:N` small stat tiles · `hero` identity
 * card · `label` group label · `card:N` card header and N rows · `form:N` card
 * header and N rows of two fields · `toolbar` search and filter chips ·
 * `block:H` plain card H px high. `card-:N` and `form-:N` skip the header.
 */
@Component({
  selector: 'relay-settings-skeleton',
  host: { class: 'settings-skeleton', role: 'status', 'aria-busy': 'true', 'aria-label': 'Cargando…' },
  styles: `
    :host { display: flex; flex-direction: column; gap: 20px; min-width: 0; pointer-events: none; }
    .bone { display: block; border-radius: 6px; background-color: var(--color-surface-inset); }
    @media (prefers-reduced-motion: no-preference) { .bone { animation: skeleton-pulse 1.2s ease-in-out infinite; } }
    @keyframes skeleton-pulse { 50% { opacity: 0.55; } }
    .grid { display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); gap: 12px; }
    .grid--stats { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
    @media (max-width: 900px) { .grid:not(.grid--stats) { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .tile { height: 123px; border-radius: 14px; }
    .stat { height: 66px; border-radius: 10px; }
    .label { width: 120px; height: 10px; margin: 11px 0 -5px; }
    .card { gap: 0; }
    .head { display: flex; align-items: center; gap: 8px; height: 65px; margin: -16px -16px 0; padding: 0 16px; border-bottom: 1px solid var(--border-primary);
      border-radius: var(--radius-xl) var(--radius-xl) 0 0; background-color: color-mix(in oklab, var(--color-surface-inset) 60%, transparent); }
    .head--plain { height: 40px; margin: 0 0 16px; padding: 0; border-bottom: 0; background-color: transparent; }
    .icon { flex-shrink: 0; width: 34px; height: 34px; border-radius: 10px; }
    .head .icon { align-self: flex-start; width: 16px; height: 16px; margin-top: 22px; border-radius: 4px; }
    .head--plain .icon { margin-top: 2px; }
    .lines { display: flex; flex-direction: column; gap: 7px; flex: 1; min-width: 0; }
    .line { width: 40%; height: 12px; }
    .line--sub { width: 70%; height: 10px; }
    .row { display: flex; align-items: center; gap: 14px; height: 68px; margin: 0 -16px; padding: 0 16px; border-top: 1px solid var(--border-primary); }
    .head + .row { border-top: 0; }
    .card > .row:first-child { margin-top: -16px; border-top: 0; }
    .row:last-child { margin-bottom: -16px; }
    .row .icon { width: 32px; height: 32px; border-radius: 9px; }
    .row .line { width: 32%; }
    .row .line--sub { width: 55%; }
    .button { flex-shrink: 0; width: 84px; height: 30px; border-radius: 8px; }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 720px) { .fields { grid-template-columns: minmax(0, 1fr); } }
    .field { height: 59px; }
    .hero { flex-direction: row; align-items: center; gap: 20px; height: 123px; padding: 20px; }
    .avatar { flex-shrink: 0; width: 76px; height: 76px; border-radius: 999px; }
    .toolbar { display: flex; gap: 8px; flex-wrap: wrap; }
    .search { flex: 1 1 240px; height: 38px; border-radius: 8px; }
    .chip { width: 96px; height: 31px; border-radius: 999px; }
  `,
  template: `
    @for (block of blocks(); track $index) {
      @switch (block.kind) {
        @case ('tiles') {
          <div class="grid" [style.--cols]="block.n">
            @for (i of range(block.n); track i) {
              <span class="bone tile"></span>
            }
          </div>
        }
        @case ('stats') {
          <div class="grid grid--stats">
            @for (i of range(block.n); track i) {
              <span class="bone stat"></span>
            }
          </div>
        }
        @case ('hero') {
          <div class="card hero">
            <span class="bone avatar"></span>
            <span class="lines"><span class="bone line"></span><span class="bone line line--sub"></span></span>
            <span class="bone button"></span>
          </div>
        }
        @case ('label') {
          <span class="bone label"></span>
        }
        @case ('toolbar') {
          <div class="toolbar"><span class="bone search"></span><span class="bone chip"></span><span class="bone chip"></span><span class="bone chip"></span></div>
        }
        @case ('block') {
          <div class="card bone" [style.height.px]="block.n"></div>
        }
        @default {
          <div class="card">
            @if (block.head) {
              <div class="head" [class.head--plain]="block.kind === 'form'">
                <span class="bone icon"></span>
                <span class="lines"><span class="bone line"></span><span class="bone line line--sub"></span></span>
              </div>
            }
            @if (block.kind === 'form') {
              <div class="fields">
                @for (i of range(block.n * 2); track i) {
                  <span class="bone field"></span>
                }
              </div>
            } @else {
              @for (i of range(block.n); track i) {
                <div class="row">
                  <span class="bone icon"></span>
                  <span class="lines"><span class="bone line"></span><span class="bone line line--sub"></span></span>
                  <span class="bone button"></span>
                </div>
              }
            }
          </div>
        }
      }
    }
  `,
})
export class SettingsSkeleton {
  readonly shape = input('card:3');
  protected readonly blocks = computed(() => skeletonBlocks(this.shape()));

  protected range(count: number): number[] {
    return Array.from({ length: count }, (_, index) => index);
  }
}

export const SETTINGS_UI = [SettingsHead, CardHead, Callout, SettingsSkeleton];
