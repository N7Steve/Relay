import { Component, type ElementRef, afterNextRender, input, output, viewChild } from '@angular/core';
import { Icon } from '../../shared/icon';

/**
 * Centred modal with the transaction-drawer look (txd-* styles): eyebrow,
 * close button, a body of cards and a sticky footer. Content goes inside;
 * buttons for the footer carry the `dialog-actions` attribute.
 */
@Component({
  selector: 'relay-catalog-dialog',
  imports: [Icon],
  styles: `
    .drawer-panel { width: min(560px, 100%); }
    .drawer-panel.wide { width: min(720px, 100%); }
    .txd-eyebrow .icon { color: var(--tone); }
    .txd-footer:empty { display: none; }
  `,
  template: `
    <dialog #dialog class="drawer drawer--center" [attr.aria-label]="eyebrow()" (cancel)="$event.preventDefault(); closed.emit()"
      (mousedown)="pressStart = $event.target" (click)="onBackdrop($event)">
      <div class="drawer-panel txd" [class.wide]="wide()" [style.--tone]="tone()">
        <header class="txd-top">
          <span class="txd-eyebrow"><relay-icon [name]="icon()" />{{ eyebrow() }}</span>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="closed.emit()"><relay-icon name="x" /></button>
        </header>
        <div class="txd-body"><ng-content /></div>
        <footer class="txd-footer"><ng-content select="[dialog-actions]" /></footer>
      </div>
    </dialog>
  `,
})
export class CatalogDialog {
  readonly eyebrow = input.required<string>();
  readonly icon = input('shapes');
  /** CSS colour for the accents (a category colour, a token…). */
  readonly tone = input('var(--text-secondary)');
  readonly wide = input(false);
  readonly closed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected pressStart: EventTarget | null = null;

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected onBackdrop(event: MouseEvent): void {
    const dialog = this.dialog().nativeElement;
    if (event.target === dialog && this.pressStart === dialog) this.closed.emit();
  }
}
