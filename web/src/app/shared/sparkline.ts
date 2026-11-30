import { Component, computed, input } from '@angular/core';

/**
 * Polyline for a tiny trend chart in a 32×20 box; exported for tests.
 * A flat series is drawn through the middle, not along the bottom edge,
 * so it reads as "no change" instead of an underline next to the figure.
 */
export function sparklinePath(points: readonly number[], width = 32, height = 20): string {
  if (points.length < 2) return '';
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min;
  const pad = 3;
  return points
    .map((value, index) => {
      const x = (index / (points.length - 1)) * width;
      const y = span ? pad + (1 - (value - min) / span) * (height - 2 * pad) : height / 2;
      return `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/** 30-day balance line next to each account, coloured by its trend (currentColor). */
@Component({
  selector: 'relay-sparkline',
  template: `
    <svg viewBox="0 0 32 20" width="32" height="20" aria-hidden="true">
      <path [attr.d]="path()" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
    </svg>
  `,
})
export class Sparkline {
  readonly points = input.required<number[]>();
  protected readonly path = computed(() => sparklinePath(this.points()));
}
