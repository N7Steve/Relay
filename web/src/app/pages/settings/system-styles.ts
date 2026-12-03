/** Rows, chips and dialogs shared by the accounts and system sections (component styles only). */
export const LOCAL_STYLES = `
  .chips { display: flex; gap: 6px; flex-wrap: wrap; }
  .chip { padding: 5px 12px; border: 1px solid var(--border-secondary); border-radius: 999px; font-size: 13px;
    color: var(--text-secondary); background-color: transparent; cursor: pointer; }
  .chip[aria-pressed='true'] { color: var(--text-primary); border-color: var(--text-primary); }
  .controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
  .mini { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-secondary); }
  .soft { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: var(--font-weight-medium);
    color: var(--tone, var(--text-secondary)); background-color: color-mix(in oklab, var(--tone, var(--text-secondary)) 12%, transparent); }
  .inline-select { width: auto; min-width: 140px; padding: 5px 8px; font-size: 13px; }
  .amount { font-variant-numeric: tabular-nums; font-weight: var(--font-weight-medium); }
  .account-link { color: inherit; text-decoration: none; }
  .account-link:hover strong { text-decoration: underline; }
  .row--muted .row-main { opacity: 0.6; }
  .row-wrap { display: flex; flex-direction: column; border-bottom: 1px solid var(--border-primary); }
  .row-wrap:last-child { border-bottom: 0; }
  .row-wrap > .row { border-bottom: 0; }
  .detail { display: flex; flex-direction: column; gap: 12px; margin: 0 16px 14px 64px; padding: 14px; border-radius: 12px;
    background-color: var(--color-surface-inset); animation: reveal 160ms ease-out; }
  .detail h4 { font-size: 13px; font-weight: var(--font-weight-medium); }
  .detail-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: 14px; }
  .detail-row small { display: block; color: var(--text-secondary); font-size: 12px; }
  .dialog { width: min(520px, calc(100vw - 32px)); padding: 0; border: 0; border-radius: 16px; color: var(--text-primary);
    background-color: var(--color-container); box-shadow: var(--shadow-xl); }
  .dialog::backdrop { background-color: var(--bg-overlay); }
  .dialog-body { display: flex; flex-direction: column; gap: 14px; padding: 20px; }
  .dialog-body header p { margin-top: 2px; font-size: 13px; color: var(--text-secondary); }
  .expand { transition: transform 160ms ease; }
  .expand[data-open='true'] { transform: rotate(180deg); }
  @media (max-width: 720px) { .row { flex-wrap: wrap; } .controls { width: 100%; justify-content: flex-start; } .detail { margin-left: 16px; } }
`;
