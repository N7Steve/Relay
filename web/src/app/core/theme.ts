import { Injectable, effect, inject, signal } from '@angular/core';
import { Session } from './session';

export type ThemeChoice = 'light' | 'dark' | 'system' | 'relay';
const KEY = 'relay-web.theme';
const CHOICES: readonly ThemeChoice[] = ['light', 'dark', 'relay', 'system'];

function stored(): ThemeChoice | null {
  try {
    const value = localStorage.getItem(KEY);
    return CHOICES.includes(value as ThemeChoice) ? (value as ThemeChoice) : null;
  } catch {
    return null;
  }
}

export const THEME_LABELS: Record<ThemeChoice, string> = {
  light: 'Claro',
  dark: 'Oscuro',
  relay: 'Relay',
  system: 'Sistema',
};

/**
 * Follows the theme chosen in Relay (light, dark, system or the Relay palette)
 * unless this browser picked another one.
 */
@Injectable({ providedIn: 'root' })
export class Theme {
  private readonly session = inject(Session);
  private readonly local = signal<ThemeChoice | null>(stored());
  private readonly media = window.matchMedia?.('(prefers-color-scheme: dark)');
  private readonly systemDark = signal(this.media?.matches ?? false);
  readonly choice = signal<ThemeChoice>('system');

  constructor() {
    this.media?.addEventListener?.('change', (event) => this.systemDark.set(event.matches));
    effect(() => {
      const choice = this.local() ?? this.session.user()?.theme ?? 'system';
      this.choice.set(choice);
      applyTheme(document.documentElement, choice, this.systemDark());
    });
  }

  /** Drop this browser's choice and follow the theme saved in Relay. */
  followAccount(): void {
    this.local.set(null);
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* storage unavailable */
    }
  }

  /** Cycles light → dark → Relay → system for this browser only. */
  cycle(): void {
    const next = CHOICES[(CHOICES.indexOf(this.choice()) + 1) % CHOICES.length];
    const update = () => this.local.set(next);
    if (document.startViewTransition && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      document.startViewTransition(update);
    } else {
      update();
    }
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* storage unavailable */
    }
  }
}

/** Same attributes as the classic theme controller, so theme-relay.css applies. */
export function applyTheme(root: HTMLElement, choice: ThemeChoice, systemDark: boolean): void {
  const dark = choice === 'dark' || choice === 'relay' || (choice === 'system' && systemDark);
  root.dataset['theme'] = dark ? 'dark' : 'light';
  if (choice === 'relay') root.dataset['palette'] = 'relay';
  else delete root.dataset['palette'];
}
