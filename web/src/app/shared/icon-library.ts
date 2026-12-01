import { Component, ElementRef, Injectable, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { type IconNode, LUCIDE } from './lucide.generated';

/**
 * The whole Lucide library (lucide-static, ISC; same version as the bundled icons), available to
 * any part of Relay web. The interface ships only the icons it uses (`lucide.generated.ts`); the
 * full geometry and search tags are static assets (angular.json copies them to /icons/lucide)
 * fetched once, the first time an icon outside the bundle or the icon picker is needed.
 * Search (Spanish synonyms) lives in icon-search.ts and the picker in icon-picker.ts, so pages
 * that only show icons do not carry them.
 */
export interface IconLibraryData {
  names: string[];
  nodes: Record<string, IconNode>;
  tags: Record<string, string[]>;
}

/** Earlier Relay web names, kept so existing templates keep working. */
const LEGACY: Record<string, string> = {
  transactions: 'credit-card',
  chart: 'chart-bar',
  budget: 'pie-chart',
  logout: 'log-out',
  external: 'external-link',
  theme: 'sun-moon',
  close: 'x',
  refresh: 'refresh-cw',
  calendar: 'calendar-days',
};

/** Shown for a name that exists nowhere (and the default category icon). */
export const FALLBACK_ICON = 'shapes';

/** Starting points for categories; the search covers the whole library. */
export const CATEGORY_ICON_SUGGESTIONS = [
  'shapes', 'shopping-cart', 'shopping-basket', 'shopping-bag', 'utensils', 'coffee', 'pizza', 'car', 'fuel', 'bus',
  'train', 'plane', 'house', 'lightbulb', 'zap', 'droplet', 'flame', 'wifi', 'smartphone', 'tv', 'heart-pulse',
  'pill', 'stethoscope', 'dumbbell', 'graduation-cap', 'school', 'book', 'baby', 'dog', 'cat', 'paw-print', 'gift',
  'shirt', 'scissors', 'sparkles', 'film', 'music', 'gamepad-2', 'ticket', 'luggage', 'tree-palm', 'briefcase',
  'banknote', 'coins', 'piggy-bank', 'trending-up', 'landmark', 'percent', 'receipt', 'credit-card', 'wallet',
  'hand-coins', 'shield', 'umbrella', 'building', 'wrench', 'hammer', 'sofa', 'washing-machine', 'heart-handshake', 'tag',
];

const assetUrl = (file: string) => new URL(`icons/lucide/${file}`, document.baseURI).href;

async function fetchJson<T>(file: string): Promise<T> {
  const response = await fetch(assetUrl(file));
  if (!response.ok) throw new Error(`${file}: ${response.status}`);
  return (await response.json()) as T;
}

/** Loads the library once, on demand, and searches it. Loading never throws: on failure the
 * icons fall back to the bundled ones and a later request retries. */
@Injectable({ providedIn: 'root' })
export class IconLibrary {
  private readonly nodes = signal<Record<string, IconNode> | null>(null);
  private readonly tags = signal<Record<string, string[]> | null>(null);
  private nodesRequest: Promise<void> | null = null;
  private tagsRequest: Promise<void> | null = null;
  /** The geometry could not be fetched: unknown names show the fallback icon. */
  readonly failed = signal(false);
  /** Geometry and tags, once both arrived (the picker needs both). */
  readonly loaded = computed<IconLibraryData | null>(() => {
    const nodes = this.nodes();
    const tags = this.tags();
    return nodes && tags ? { names: Object.keys(nodes).sort(), nodes, tags } : null;
  });

  /** Fetches the geometry of every icon (to render names outside the bundle). */
  loadNodes(): Promise<void> {
    this.nodesRequest ??= fetchJson<Record<string, IconNode>>('icon-nodes.json').then(
      (nodes) => {
        this.nodes.set(nodes);
        this.failed.set(false);
      },
      () => {
        this.nodesRequest = null;
        this.failed.set(true);
      },
    );
    return this.nodesRequest;
  }

  /** Fetches geometry and search tags (for the picker). */
  load(): Promise<void> {
    this.tagsRequest ??= fetchJson<Record<string, string[]>>('tags.json').then(
      (tags) => this.tags.set(tags),
      () => {
        this.tagsRequest = null;
        this.failed.set(true);
      },
    );
    return Promise.all([this.loadNodes(), this.tagsRequest]).then(() => undefined);
  }

  /**
   * The geometry for a name: from the bundle at once, otherwise from the library. Returns
   * `undefined` while the library is still loading (the call starts it) and `null` when the name
   * does not exist. Reads signals, so effects and computeds update when the library arrives.
   */
  node(name: string): IconNode | null | undefined {
    const bundled = LUCIDE[name] ?? LUCIDE[LEGACY[name] ?? ''];
    if (bundled) return bundled;
    const nodes = this.nodes();
    if (nodes) return nodes[name] ?? null;
    if (this.failed()) return null;
    untracked(() => void this.loadNodes());
    return undefined;
  }
}

const SVG = 'http://www.w3.org/2000/svg';

/**
 * Any Lucide icon by name (`<relay-icon>`, also `<relay-lib-icon>`): bundled icons render at
 * once; others come from the library, keeping the same box (an empty SVG) while it loads, and
 * unknown names show the fallback icon. Colour follows currentColor, size follows the `.icon` box.
 */
@Component({
  selector: 'relay-icon, relay-lib-icon',
  host: { class: 'icon', 'aria-hidden': 'true' },
  template: '',
})
export class LibIcon {
  readonly name = input.required<string>();
  /** Stroke width as in Lucide (2 by default). */
  readonly stroke = input<number>(2);
  private readonly library = inject(IconLibrary);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect(() => {
      const found = this.library.node(this.name());
      const node = found === null ? LUCIDE[FALLBACK_ICON] : found;
      const svg = document.createElementNS(SVG, 'svg');
      for (const [key, value] of Object.entries({
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': String(this.stroke()),
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })) {
        svg.setAttribute(key, value);
      }
      for (const [tag, attributes] of node ?? []) {
        const child = document.createElementNS(SVG, tag);
        for (const [key, value] of Object.entries(attributes)) child.setAttribute(key, String(value));
        svg.appendChild(child);
      }
      this.host.nativeElement.replaceChildren(svg);
    });
  }
}
