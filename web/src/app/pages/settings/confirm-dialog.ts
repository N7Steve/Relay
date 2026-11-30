import { Component, type ElementRef, afterNextRender, computed, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Icon } from '../../shared/icon';

/**
 * Modal confirmation for destructive settings actions. With `phrase` set the
 * user must type it before the action is enabled (high-severity, like classic
 * CustomConfirm with high_severity).
 */
@Component({
  selector: 'relay-settings-confirm',
  imports: [FormsModule, Icon],
  styles: `
    dialog { width: min(460px, calc(100vw - 32px)); padding: 0; border: 0; border-radius: 16px; color: var(--text-primary);
      background-color: var(--color-container); box-shadow: var(--shadow-xl); }
    dialog::backdrop { background-color: var(--bg-overlay); }
    .body { display: flex; flex-direction: column; gap: 14px; padding: 20px; }
    .head { display: flex; gap: 12px; align-items: flex-start; }
    .mark { display: grid; place-items: center; flex-shrink: 0; width: 36px; height: 36px; border-radius: 10px; font-size: 18px;
      color: var(--color-destructive); background-color: color-mix(in oklab, var(--color-destructive) 12%, transparent); }
    h2 { font-size: 16px; font-weight: var(--font-weight-medium); }
    p { font-size: 14px; color: var(--text-secondary); }
    code { padding: 1px 6px; border-radius: 6px; font-family: var(--font-mono); font-size: 13px; color: var(--text-primary);
      background-color: var(--color-surface-inset); }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
  `,
  template: `
    <dialog #dialog (cancel)="$event.preventDefault(); cancelled.emit()" (click)="onBackdrop($event)">
      <form class="body" (ngSubmit)="confirm()">
        <div class="head">
          <span class="mark" aria-hidden="true"><relay-icon name="triangle-alert" /></span>
          <div>
            <h2>{{ title() }}</h2>
            <p>{{ body() }}</p>
          </div>
        </div>
        @if (phrase(); as text) {
          <label class="form-field">
            <span class="form-field__label">Escribe <code>{{ text }}</code> para confirmar</span>
            <input class="form-field__input" name="typed" autocomplete="off" [ngModel]="typed()" (ngModelChange)="typed.set($event)" />
          </label>
        }
        <div class="actions">
          <button type="button" class="button button--secondary" (click)="cancelled.emit()">Cancelar</button>
          <button type="submit" class="button button--danger" [disabled]="!ready() || busy()">
            @if (busy()) {
              <relay-icon name="loader-circle" class="spin" />
            }
            {{ action() }}
          </button>
        </div>
      </form>
    </dialog>
  `,
})
export class ConfirmDialog {
  readonly title = input.required<string>();
  readonly body = input('');
  readonly action = input('Confirmar');
  readonly phrase = input<string | null>(null);
  readonly busy = input(false);
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();
  protected readonly typed = signal('');
  protected readonly ready = computed(() => !this.phrase() || this.typed().trim() === this.phrase());
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected confirm(): void {
    if (this.ready()) this.confirmed.emit();
  }

  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.cancelled.emit();
  }
}
