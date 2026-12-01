import { Injectable, effect, inject, signal } from '@angular/core';
import { Session } from './session';

export type ThemeChoice =
  | 'light'
  | 'dark'
  | 'relay'
  | 'ilos'
  | 'grafito'
  | 'aurora'
  | 'ocaso'
  | 'malva'
  | 'medianoche'
  | 'abisal'
  | 'boreal'
  | 'nebulosa';
const KEY = 'relay-web.theme';
/** Picker and cycle order: base modes, the Relay palette, the sober palettes, then the Ilos-style ones. */
export const THEME_CHOICES: readonly ThemeChoice[] = [
  'light',
  'dark',
  'relay',
  'ilos',
  'grafito',
  'aurora',
  'ocaso',
  'malva',
  'medianoche',
  'abisal',
  'boreal',
  'nebulosa',
];

/**
 * Retired choices and the theme they now paint with (as User::LEGACY_THEMES).
 * "system" has no fixed answer here: it follows the device (see normalizeTheme).
 */
const LEGACY_THEMES: Record<string, ThemeChoice> = { papel: 'ocaso', niebla: 'aurora', laguna: 'aurora', duna: 'ocaso' };

/**
 * Palettes are a base mode plus data-palette on <html>. "relay" also exists in
 * classic (theme-relay.css); the rest live in styles/themes.css and classic
 * paints them with their base mode (User::THEME_PALETTES).
 */
const PALETTE_MODES: Partial<Record<ThemeChoice, 'light' | 'dark'>> = {
  relay: 'dark',
  ilos: 'dark',
  grafito: 'dark',
  aurora: 'dark',
  ocaso: 'dark',
  malva: 'dark',
  medianoche: 'dark',
  abisal: 'dark',
  boreal: 'dark',
  nebulosa: 'dark',
};

/**
 * A stored or served theme as a current choice: retired palettes map to their
 * successor, and "system", an unknown value or no preference follow the device.
 */
export function normalizeTheme(value: string | null | undefined, systemDark: boolean): ThemeChoice {
  if (value && THEME_CHOICES.includes(value as ThemeChoice)) return value as ThemeChoice;
  if (value && LEGACY_THEMES[value]) return LEGACY_THEMES[value];
  return systemDark ? 'dark' : 'light';
}

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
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
  aurora: 'Aurora',
  ocaso: 'Ocaso',
  malva: 'Malva',
  medianoche: 'Medianoche',
  abisal: 'Abisal',
  boreal: 'Boreal',
  nebulosa: 'Nebulosa',
};

/**
 * Follows the theme chosen in Relay (light, dark or one of the palettes)
 * unless this browser picked another one.
 */
@Injectable({ providedIn: 'root' })
export class Theme {
  private readonly session = inject(Session);
  private readonly local = signal<string | null>(stored());
  private readonly media = window.matchMedia?.('(prefers-color-scheme: dark)');
  private readonly systemDark = signal(this.media?.matches ?? false);
  readonly choice = signal<ThemeChoice>(normalizeTheme(null, this.systemDark()));

  constructor() {
    this.media?.addEventListener?.('change', (event) => this.systemDark.set(event.matches));
    effect(() => {
      const choice = normalizeTheme(this.local() ?? this.session.user()?.theme, this.systemDark());
      this.choice.set(choice);
      applyTheme(document.documentElement, choice);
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

/** Base mode a choice paints with. */
export function themeMode(choice: ThemeChoice): 'light' | 'dark' {
  return PALETTE_MODES[choice] ?? (choice === 'dark' ? 'dark' : 'light');
}

/** Same attributes as the classic theme controller, so theme-relay.css applies. */
export function applyTheme(root: HTMLElement, choice: ThemeChoice): void {
  root.dataset['theme'] = themeMode(choice);
  if (PALETTE_MODES[choice]) root.dataset['palette'] = choice;
  else delete root.dataset['palette'];
}
