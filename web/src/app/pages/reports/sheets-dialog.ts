import { Component, type ElementRef, afterNextRender, computed, input, output, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ReportPeriod } from '../../core/reports';
import { Icon } from '../../shared/icon';
import { sheetsFeedUrl } from './breakdown-api';

/**
 * How to pull the monthly breakdown into Google Sheets with IMPORTDATA, as in
 * classic Relay: the feed needs an API key that the user appends themselves;
 * the page never puts one in the URL.
 */
@Component({
  selector: 'relay-sheets-dialog',
  imports: [Icon, RouterLink],
  styles: `
    dialog { width: min(520px, calc(100vw - 32px)); padding: 0; border: 0; border-radius: 16px; color: var(--text-primary);
      background-color: var(--color-container); box-shadow: var(--shadow-xl); }
    dialog::backdrop { background-color: var(--bg-overlay); }
    .body { display: flex; flex-direction: column; gap: 14px; padding: 20px; font-size: 14px; color: var(--text-secondary); }
    .head { display: flex; align-items: center; gap: 12px; }
    .head h2 { flex: 1; font-size: 16px; font-weight: var(--font-weight-medium); color: var(--text-primary); }
    .mark { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; font-size: 18px;
      color: var(--color-green-500); background-color: color-mix(in oklab, var(--color-green-500) 12%, transparent); }
    ol { display: flex; flex-direction: column; gap: 6px; margin: 0; padding-left: 20px; }
    code { display: block; padding: 10px 12px; border-radius: 10px; font-family: var(--font-mono); font-size: 12px; word-break: break-all;
      color: var(--text-primary); background-color: var(--color-surface-inset); }
    .row { display: flex; gap: 8px; align-items: flex-start; }
    .row code { flex: 1; }
    .warn { display: flex; gap: 8px; color: var(--color-orange-500); font-size: 13px; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
  `,
  template: `
    <dialog #dialog (cancel)="$event.preventDefault(); closed.emit()" (click)="onBackdrop($event)">
      <div class="body">
        <div class="head">
          <span class="mark" aria-hidden="true"><relay-icon name="external-link" /></span>
          <h2>Abrir en Google Sheets</h2>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="closed.emit()"><relay-icon name="x" /></button>
        </div>
        <p>Google Sheets puede leer este desglose mensual con la fórmula <strong>IMPORTDATA</strong> si le das una clave API de solo lectura.</p>
        <ol>
          <li>Crea una clave API con permiso de lectura en Ajustes › Seguridad.</li>
          <li>Copia la clave; solo se muestra una vez.</li>
          <li>Añádela al final de esta dirección en lugar de <em>TU_CLAVE</em>.</li>
          <li>En una hoja nueva escribe <strong>=IMPORTDATA("…")</strong> con la dirección completa.</li>
        </ol>
        <div class="row">
          <code>{{ formula() }}</code>
          <button type="button" class="icon-button" [attr.aria-label]="copied() ? 'Copiada' : 'Copiar fórmula'" [title]="copied() ? 'Copiada' : 'Copiar fórmula'"
            (click)="copy()"><relay-icon [name]="copied() ? 'check' : 'copy'" /></button>
        </div>
        <p class="warn"><relay-icon name="triangle-alert" />Quien vea la hoja verá la clave. Usa una clave solo de lectura y revócala si la compartes.</p>
        <div class="actions">
          <a class="button button--secondary" routerLink="/settings" [queryParams]="{ section: 'security' }" (click)="closed.emit()"><relay-icon name="key" />Ir a claves API</a>
          <a class="button button--primary" href="https://sheets.google.com/create" target="_blank" rel="noopener"><relay-icon name="external-link" />Abrir Google Sheets</a>
        </div>
      </div>
    </dialog>
  `,
})
export class SheetsDialog {
  readonly period = input.required<ReportPeriod>();
  readonly closed = output<void>();
  protected readonly copied = signal(false);
  protected readonly formula = computed(() => `=IMPORTDATA("${sheetsFeedUrl(this.period())}&api_key=TU_CLAVE")`);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.formula());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.copied.set(false);
    }
  }

  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.closed.emit();
  }
}
