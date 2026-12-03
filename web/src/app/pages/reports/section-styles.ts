/** Styles shared by the sections of the report (component styles only). */
export const REPORT_SECTION_STYLES = `
  /* The host only groups the section's content: its card lays it out. */
  :host { display: contents; }
  .report-table { width: 100%; font-size: 13.5px; }
  .report-table th { text-align: left; font-size: 12px; font-weight: var(--font-weight-medium); color: var(--text-secondary); }
  .report-table .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .report-table .strong, .strong { font-weight: var(--font-weight-semibold); }
  .pill { margin-left: 8px; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: var(--font-weight-medium);
    color: var(--text-secondary); background-color: var(--color-surface-inset); }
  .row-link { display: inline-flex; align-items: center; gap: 6px; color: var(--text-primary); font-weight: var(--font-weight-medium); }
  .row-link:hover { text-decoration: underline; }
  .group-title { display: flex; align-items: center; gap: 8px; margin-bottom: -6px; font-size: 13px; font-weight: var(--font-weight-semibold);
    text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-secondary); }
  /* Shared rows */
  .cat-icon { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 10px; font-size: 15px;
    color: var(--tone); background-color: color-mix(in srgb, var(--tone) 14%, transparent); }
  .breakdown-bar { height: 6px; overflow: hidden; border-radius: 999px; background-color: var(--color-container-inset); }
  .breakdown-bar span { display: block; height: 100%; border-radius: inherit; }
  .breakdown-amount { text-align: right; font-variant-numeric: tabular-nums; font-weight: var(--font-weight-semibold); }
`;
