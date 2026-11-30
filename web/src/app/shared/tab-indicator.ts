import { DestroyRef, Directive, ElementRef, afterNextRender, inject } from '@angular/core';

/**
 * Sliding active pill for a `.tabs` or `.segmented` group: put `relayTabIndicator` on the
 * group and keep marking the chosen child with `.active`. The pill (styles.css, motion block)
 * follows that child; it is absolutely positioned, so it never shifts layout.
 */
@Directive({
  selector: '[relayTabIndicator]',
  host: { class: 'tab-indicator' },
})
export class TabIndicator {
  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      let frame = 0;
      const place = () => {
        frame = 0;
        const active = host.querySelector<HTMLElement>(':scope > .active');
        if (!active) {
          host.classList.remove('tab-indicator--on');
          return;
        }
        host.style.setProperty('--indicator-x', `${active.offsetLeft}px`);
        host.style.setProperty('--indicator-y', `${active.offsetTop}px`);
        host.style.setProperty('--indicator-w', `${active.offsetWidth}px`);
        host.style.setProperty('--indicator-h', `${active.offsetHeight}px`);
        if (!host.classList.contains('tab-indicator--on')) {
          host.classList.add('tab-indicator--on');
          // Slide only from the second placement on: the first one appears in place.
          requestAnimationFrame(() => host.classList.add('tab-indicator--ready'));
        }
      };
      const schedule = () => {
        if (!frame) frame = requestAnimationFrame(place);
      };

      const resize = new ResizeObserver(schedule);
      const watchChildren = () => {
        resize.disconnect();
        resize.observe(host);
        for (const child of Array.from(host.children)) resize.observe(child);
      };
      const mutations = new MutationObserver((records) => {
        if (records.some((record) => record.type === 'childList')) watchChildren();
        schedule();
      });
      mutations.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      watchChildren();
      place();

      destroyRef.onDestroy(() => {
        mutations.disconnect();
        resize.disconnect();
        if (frame) cancelAnimationFrame(frame);
      });
    });
  }
}
