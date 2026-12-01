import { Injectable, signal, type WritableSignal } from '@angular/core';

/** A signal persisted in this browser (layout preferences only, never data). */
export function storedSignal<T>(key: string, fallback: T): WritableSignal<T> {
  let initial = fallback;
  try {
    const raw = localStorage.getItem(`relay-web.${key}`);
    if (raw !== null) initial = JSON.parse(raw) as T;
  } catch {
    /* storage unavailable or corrupt */
  }
  const value = signal<T>(initial);
  const set = value.set.bind(value);
  value.set = (next: T) => {
    set(next);
    try {
      localStorage.setItem(`relay-web.${key}`, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
  };
  value.update = (fn: (current: T) => T) => value.set(fn(value()));
  return value;
}

/** Shell layout choices shared by the shell and Ajustes (this browser only). */
@Injectable({ providedIn: 'root' })
export class LayoutPrefs {
  /** Section rail with icons only, no labels (desktop; the mobile drawer keeps them). */
  readonly compactRail = storedSignal('rail-compact', false);
}

/** Open/closed state of sidebar groups, keyed like the classic persisted disclosures. */
export class Disclosures {
  private readonly state: WritableSignal<Record<string, boolean>>;

  /** `defaults` sets the initial state per id; anything else starts open. */
  constructor(
    key: string,
    private readonly defaults: Record<string, boolean> = {},
  ) {
    this.state = storedSignal<Record<string, boolean>>(key, {});
  }

  isOpen(id: string): boolean {
    return this.state()[id] ?? this.defaults[id] ?? true;
  }

  toggle(id: string): void {
    const open = this.isOpen(id);
    this.state.update((state) => ({ ...state, [id]: !open }));
  }
}
