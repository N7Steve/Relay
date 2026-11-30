import { Injectable, effect, inject, signal } from '@angular/core';
import { Session } from './session';

export type ThemeChoice = 'light' | 'dark' | 'system' | 'relay' | 'ilos' | 'grafito' | 'papel' | 'niebla';
const KEY = 'relay-web.theme';
/** Picker and cycle order: base modes, the Relay palette, the sober palettes, then system. */
export const THEME_CHOICES: readonly ThemeChoice[] = ['light', 'dark', 'relay', 'ilos', 'grafito', 'papel', 'niebla', 'system'];

/**
 * Palettes are a base mode plus data-palette on <html>. "relay" also exists in
 * classic (theme-relay.css); the rest live in styles/themes.css and classic
 * paints them with their base mode (User::THEME_PALETTES).
 */
const PALETTE_MODES: Partial<Record<ThemeChoice, 'light' | 'dark'>> = {
  relay: 'dark',
  ilos: 'dark',
  grafito: 'dark',
  papel: 'light',
  niebla: 'light',
};

function stored(): ThemeChoice | null {
  try {
    const value = localStorage.getItem(KEY);
    return THEME_CHOICES.includes(value as ThemeChoice) ? (value as ThemeChoice) : null;
  } catch {
    return null;
  }
}

export const THEME_LABELS: Record<ThemeChoice, string> = {
  light: 'Claro',
  dark: 'Oscuro',
  relay: 'Relay',
  ilos: 'Ilos',
  grafito: 'Grafito',
  papel: 'Papel',
  niebla: 'Niebla',
  system: 'Sistema',
};

/**
 * Follows the theme chosen in Relay (light, dark, system or one of the palettes)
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

  /** Cycles through THEME_CHOICES for this browser only. */
  cycle(): void {
    const next = nextTheme(this.choice());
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

export function nextTheme(choice: ThemeChoice): ThemeChoice {
  return THEME_CHOICES[(THEME_CHOICES.indexOf(choice) + 1) % THEME_CHOICES.length];
}

/** Base mode a choice paints with (the palette's own mode, or the system's). */
export function themeMode(choice: ThemeChoice, systemDark: boolean): 'light' | 'dark' {
  if (choice === 'system') return systemDark ? 'dark' : 'light';
  return PALETTE_MODES[choice] ?? (choice === 'dark' ? 'dark' : 'light');
}

/** Same attributes as the classic theme controller, so theme-relay.css applies. */
export function applyTheme(root: HTMLElement, choice: ThemeChoice, systemDark: boolean): void {
  root.dataset['theme'] = themeMode(choice, systemDark);
  if (PALETTE_MODES[choice]) root.dataset['palette'] = choice;
  else delete root.dataset['palette'];
}
