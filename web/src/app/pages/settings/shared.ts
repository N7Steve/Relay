import { signal } from '@angular/core';
import { errorMessage } from '../../core/api';
import { parseDate } from '../../core/format';

/** Busy flag, error and confirmation message of one settings section. */
export class Feedback {
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  /** False until the section's first load settles, successfully or not (see `load`). */
  readonly ready = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** The section's first load: like `run`, and marks the section ready when it settles. */
  async load(action: () => Promise<void>): Promise<boolean> {
    try {
      return await this.run(null, action);
    } finally {
      this.ready.set(true);
    }
  }

  async run(success: string | null, action: () => Promise<void>): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      await action();
      if (success) this.flash(success);
      return true;
    } catch (err) {
      this.error.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** Shows a confirmation for a few seconds (as a toast, see Callout). */
  flash(message: string): void {
    this.notice.set(message);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.notice.set(null), 3500);
  }
}

const dateTime = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dateOnly = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTime.format(date);
}

/** A day ("2026-11-30", read on the local calendar) or a timestamp, without the time. */
export function formatDay(value: string | null | undefined): string {
  if (!value) return '—';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseDate(value) : new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateOnly.format(date);
}

/** Palette offered for tags and categories (Category::COLORS in Relay). */
export const SWATCHES = ['#e99537', '#4da568', '#6471eb', '#db5a54', '#df4e92', '#c44fe9', '#eb5429', '#61c9ea', '#805dee', '#6ad28a'];

/** Styles shared by every settings section (component styles, token variables only). */
export const SECTION_STYLES = `
  :host { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
  /* First load: only the header and the skeleton show, then the whole body
     appears at once (fade only, nothing moves). See SettingsSkeleton in ui.ts. */
  :host(.is-loading) > *:not(.settings-head):not(.settings-skeleton) { display: none !important; }
  /* Fill mode backwards, never both/forwards: an opacity animation still in
     effect after it ends makes every card its own stacking context, so a
     popover opened in one card (the CSV export filters) painted under the
     cards that follow it. */
  @media (prefers-reduced-motion: no-preference) {
    :host > *:not(.settings-head):not(.settings-skeleton):not(.callout--toast) { animation: section-reveal 180ms ease-out backwards; }
  }
  @keyframes section-reveal { from { opacity: 0; } }
  .section-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .section-head h2 { font-size: 18px; font-weight: var(--font-weight-medium); }
  .section-head p { color: var(--text-secondary); font-size: 13px; margin-top: 2px; }
  .card h3 { font-size: 15px; font-weight: var(--font-weight-medium); }
  .card-sub { color: var(--text-secondary); font-size: 13px; margin-top: -10px; }
  .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .fields .wide { grid-column: 1 / -1; }
  @media (max-width: 720px) { .fields { grid-template-columns: minmax(0, 1fr); } }
  .actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
  .rows { display: flex; flex-direction: column; margin: 0 -16px -16px; border-top: 1px solid var(--border-primary); }
  .row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--border-primary); min-width: 0; }
  .row:last-child { border-bottom: 0; }
  .row-main { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  .row-main strong { font-weight: var(--font-weight-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row-main small { color: var(--text-secondary); font-size: 12px; }
  .row-side { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
  .glyph { display: inline-grid; place-items: center; width: 36px; height: 36px; flex-shrink: 0; border-radius: 10px;
    color: var(--text-secondary); background-color: var(--color-surface-inset); font-size: 18px; }
  .glyph--tone { color: var(--tone); background-color: color-mix(in srgb, var(--tone) 12%, transparent); }
  .glyph--round { border-radius: 999px; font-size: 13px; font-weight: var(--font-weight-medium); }
  .empty { color: var(--text-secondary); font-size: 14px; padding: 8px 0; }
  .switch-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 0; border-top: 1px solid var(--border-primary); }
  .switch-row:first-of-type { border-top: 0; padding-top: 0; }
  .switch-row strong { display: block; font-weight: var(--font-weight-medium); }
  .switch-row small { color: var(--text-secondary); font-size: 13px; }
  .switch { position: relative; flex-shrink: 0; width: 38px; height: 22px; border: 0; border-radius: 999px; padding: 0;
    background-color: var(--color-gray-300); cursor: pointer; transition: background-color 150ms ease; }
  .switch::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 999px;
    background-color: var(--color-white); box-shadow: var(--shadow-xs); transition: transform 150ms ease; }
  .switch[aria-checked='true'] { background-color: var(--color-success); }
  .switch[aria-checked='true']::after { transform: translateX(16px); }
  .switch:disabled { opacity: 0.5; cursor: not-allowed; }
  .swatches { display: flex; flex-wrap: wrap; gap: 6px; }
  .swatch { width: 22px; height: 22px; padding: 0; border: 2px solid transparent; border-radius: 999px; cursor: pointer;
    background-color: var(--swatch); box-shadow: inset 0 0 0 2px var(--color-container); }
  .swatch[aria-pressed='true'] { border-color: var(--swatch); }
  .inline-form { display: flex; gap: 8px; align-items: stretch; flex-wrap: wrap; }
  .inline-form .form-field { flex: 1 1 200px; }
  .stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
  .stat-tile { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 10px; background-color: var(--color-surface-inset); }
  .stat-tile strong { display: block; font-size: 15px; font-weight: var(--font-weight-medium); }
  .stat-tile small { color: var(--text-secondary); font-size: 12px; }
  .ok { color: var(--color-success); }
  .warn { color: var(--color-warning); }
  .status-dot { display: inline-block; width: 8px; height: 8px; border-radius: 999px; background-color: var(--tone, var(--color-gray-400)); }
  select.form-field__input { appearance: auto; cursor: pointer; }

  /* ── Visual hierarchy kit (see ui.ts for the header components) ── */
  :host { gap: 20px; }
  .group-label { display: flex; align-items: center; gap: 10px; margin: 8px 0 -6px; font-size: 11px; font-weight: var(--font-weight-semibold);
    letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-subdued); }
  .group-label::after { content: ''; flex: 1; height: 1px; background-color: var(--border-primary); }
  .card--soft { background-color: var(--color-surface-inset); box-shadow: none; }
  .card--hero { background-color: color-mix(in oklab, var(--tone, var(--color-indigo-500)) 6%, var(--color-container));
    background-image: radial-gradient(120% 140% at 100% 0%, color-mix(in oklab, var(--tone, var(--color-indigo-500)) 14%, transparent), transparent 60%);
    box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone, var(--color-indigo-500)) 18%, transparent); }
  .card--danger { box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--color-red-500) 35%, transparent);
    background-color: color-mix(in oklab, var(--color-red-500) 4%, var(--color-container)); }
  .card--danger .card-head { --tone: var(--color-red-500); }
  .set-list { display: flex; flex-direction: column; margin: 0 -16px -16px; }
  .set-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 14px; padding: 14px 16px;
    border-top: 1px solid var(--border-primary); }
  .set-row:first-child { border-top: 0; }
  .set-icon { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; font-size: 16px;
    color: var(--tone, var(--text-secondary)); background-color: color-mix(in oklab, var(--tone, var(--text-secondary)) 11%, transparent); }
  .set-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .set-text strong { font-size: 14px; font-weight: var(--font-weight-medium); }
  .set-text small { font-size: 12.5px; line-height: 1.4; color: var(--text-secondary); }
  .set-control { display: flex; align-items: center; gap: 8px; justify-content: flex-end; }
  @media (max-width: 640px) { .set-row { grid-template-columns: auto minmax(0, 1fr); } .set-control { grid-column: 1 / -1; justify-content: flex-start; } }
  .kv { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
  .kv > div { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; border-radius: 10px; background-color: var(--color-surface-inset); }
  .kv dt, .kv .k { font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-subdued); }
  .kv dd, .kv .v { font-size: 15px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
  .tag-soft { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11.5px;
    font-weight: var(--font-weight-medium); color: var(--tone, var(--text-secondary));
    background-color: color-mix(in oklab, var(--tone, var(--text-secondary)) 12%, transparent); }
  .tone-indigo { --tone: var(--color-indigo-500); } .tone-violet { --tone: var(--color-violet-500); } .tone-blue { --tone: var(--color-blue-500); }
  .tone-green { --tone: var(--color-green-500); } .tone-orange { --tone: var(--color-orange-500); } .tone-red { --tone: var(--color-red-500); }
  .tone-yellow { --tone: var(--color-yellow-600); } .tone-gray { --tone: var(--text-secondary); }
  .stat-tile { gap: 12px; padding: 14px; border: 0; }
  .stat-tile > .sicon { display: grid; place-items: center; flex-shrink: 0; width: 34px; height: 34px; border-radius: 10px; font-size: 17px;
    color: var(--tone, var(--text-secondary)); background-color: color-mix(in oklab, var(--tone, var(--text-secondary)) 13%, transparent); }
  .stat-tile > relay-icon { flex-shrink: 0; font-size: 18px; color: var(--tone, var(--text-secondary)); }
  .stat-tile strong { font-size: 20px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; line-height: 1.1; }
  .rows .row { transition: background-color 120ms ease; }
  .rows .row:hover { background-color: var(--color-container-hover); }
  :host-context([data-theme='dark']) .switch:not([aria-checked='true']) { background-color: var(--color-gray-600); }
`;
