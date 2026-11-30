import { DOCUMENT } from '@angular/common';
import { type EnvironmentProviders, inject, provideEnvironmentInitializer } from '@angular/core';
import type { ActivatedRouteSnapshot, ViewTransitionInfo } from '@angular/router';

/** How long after a toggle click expand/collapse motion may run (longer than --motion-slow). */
const TOGGLE_WINDOW_MS = 400;

/** Route path of a router state, without query params or fragment. */
function pathOf(route: ActivatedRouteSnapshot | null): string {
  const parts: string[] = [];
  for (let node = route; node; node = node.firstChild) parts.push(...node.url.map((segment) => segment.path));
  return parts.join('/');
}

/**
 * Router view transitions run between different pages only: query-param changes (settings
 * sections, filters, tabs kept in the URL) update in place with their own motion.
 */
export function onViewTransitionCreated({ transition, from, to }: ViewTransitionInfo): void {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || pathOf(from) === pathOf(to)) transition.skipTransition();
}

/**
 * Marks `:root[data-motion-toggle]` for a moment after the user clicks an `[aria-expanded]`
 * trigger. The `motion-expand` / `motion-collapse` classes (styles.css, motion block) only
 * animate under it, so disclosure bodies never grow on first render or when a list re-renders.
 */
export function provideMotion(): EnvironmentProviders {
  return provideEnvironmentInitializer(() => {
    const document = inject(DOCUMENT);
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    document.addEventListener(
      'click',
      (event) => {
        const target = event.target;
        if (!(target instanceof Element) || !target.closest('[aria-expanded]')) return;
        root.setAttribute('data-motion-toggle', '');
        clearTimeout(timer);
        timer = setTimeout(() => root.removeAttribute('data-motion-toggle'), TOGGLE_WINDOW_MS);
      },
      { capture: true },
    );
  });
}
