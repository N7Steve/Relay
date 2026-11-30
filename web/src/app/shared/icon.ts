import { Component, ElementRef, effect, inject, input } from '@angular/core';
import { LUCIDE } from './lucide.generated';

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

const SVG = 'http://www.w3.org/2000/svg';

/** Any Lucide icon by name (categories store theirs); colour follows currentColor, size follows font-size. */
@Component({
  selector: 'relay-icon',
  host: { class: 'icon', 'aria-hidden': 'true' },
  template: '',
})
export class Icon {
  readonly name = input.required<string>();
  /** Stroke width as in Lucide (2 by default). */
  readonly stroke = input<number>(2);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect(() => {
      const name = this.name();
      const node = LUCIDE[name] ?? LUCIDE[LEGACY[name] ?? ''] ?? LUCIDE['shapes'];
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

export type IconName = string;
