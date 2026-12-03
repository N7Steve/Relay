import { DestroyRef, inject } from '@angular/core';

/**
 * A polling timer tied to a component: once the component is destroyed it
 * never fires again, even when a request still in flight tries to re-arm it.
 * Create it in an injection context (a field initializer).
 */
export class PollTimer {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private release: (() => void) | undefined;
  private stopped = false;

  constructor(destroyRef: DestroyRef = inject(DestroyRef)) {
    destroyRef.onDestroy(() => {
      this.stopped = true;
      this.cancel();
    });
  }

  /** False once the owner is destroyed. */
  get active(): boolean {
    return !this.stopped;
  }

  /** Runs the callback after the delay, replacing any pending one (no-op once destroyed). */
  schedule(callback: () => void, ms: number): void {
    this.cancel();
    if (this.stopped) return;
    this.timer = setTimeout(callback, ms);
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const release = this.release;
    this.release = undefined;
    release?.();
  }

  /** Waits the delay; resolves false right away if the owner is (or gets) destroyed meanwhile. */
  wait(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      this.schedule(() => {
        this.release = undefined;
        resolve(true);
      }, ms);
      if (this.stopped) resolve(false);
      else this.release = () => resolve(false);
    });
  }
}
