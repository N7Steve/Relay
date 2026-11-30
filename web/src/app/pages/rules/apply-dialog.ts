import { Component, type ElementRef, afterNextRender, computed, input, output, signal, viewChild } from '@angular/core';
import { Icon } from '../../shared/icon';

/**
 * Confirms running rules on existing transactions (classic "Confirm" and
 * "Apply all"): shows how many transactions would change and lets the user
 * keep the fields they edited by hand.
 */
@Component({
  selector: 'relay-rule-apply-dialog',
  imports: [Icon],
  styles: `
    dialog { width: min(480px, calc(100vw - 32px)); padding: 0; border: 0; border-radius: 18px; color: var(--text-primary);
      background-color: var(--color-container); box-shadow: var(--shadow-xl); }
    dialog::backdrop { background-color: var(--bg-overlay); }
    .body { display: flex; flex-direction: column; gap: 16px; padding: 22px; }
    .head { display: flex; gap: 14px; align-items: flex-start; }
    .mark { display: grid; place-items: center; flex-shrink: 0; width: 44px; height: 44px; border-radius: 13px; font-size: 20px;
      color: var(--color-indigo-500); background-color: color-mix(in oklab, var(--color-indigo-500) 13%, transparent); }
    h2 { font-size: 17px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; }
    .lead { font-size: 13.5px; color: var(--text-secondary); margin-top: 2px; }
    .count { display: flex; align-items: baseline; gap: 10px; padding: 14px 16px; border-radius: 12px; background-color: var(--color-surface-inset); }
    .count strong { font-size: 30px; font-weight: var(--font-weight-semibold); letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
    .count span { font-size: 13.5px; color: var(--text-secondary); }
    .locks { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 12px; cursor: pointer;
      box-shadow: inset 0 0 0 1px var(--border-primary); }
    .locks input { margin-top: 2px; accent-color: var(--color-indigo-500); width: 16px; height: 16px; }
    .locks strong { display: block; font-size: 14px; font-weight: var(--font-weight-medium); }
    .locks small { font-size: 12.5px; color: var(--text-secondary); }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
    .warn { font-size: 12.5px; color: var(--text-secondary); }
  `,
  template: `
    <dialog #dialog (cancel)="$event.preventDefault(); cancelled.emit()" (click)="onBackdrop($event)">
      <div class="body">
        <div class="head">
          <span class="mark" aria-hidden="true"><relay-icon name="play" /></span>
          <div>
            <h2>{{ title() }}</h2>
            <p class="lead">{{ lead() }}</p>
          </div>
        </div>
        <div class="count" aria-live="polite">
          @if (count() === undefined) {
            <relay-icon name="loader-circle" class="spin" /><span>Calculando movimientos afectados…</span>
          } @else if (count() === null) {
            <span>Se revisarán todos los movimientos que cumplan las reglas.</span>
          } @else {
            <strong>{{ count()!.toLocaleString('es-ES') }}</strong><span>{{ count() === 1 ? 'movimiento cumple' : 'movimientos cumplen' }} {{ scope() }}</span>
          }
        </div>
        @if (allowKeepLocks()) {
          <label class="locks">
            <input type="checkbox" [checked]="keepLocks()" (change)="keepLocks.set($any($event.target).checked)" />
            <span>
              <strong>Respetar lo que cambiaste a mano</strong>
              <small>No se tocarán las categorías, comercios o nombres que editaste tú. Sin marcar, la regla los sobrescribe, como en Relay clásico.</small>
            </span>
          </label>
        } @else {
          <p class="warn">Se sobrescriben también los campos que editaste a mano, como en Relay clásico.</p>
        }
        <div class="actions">
          <button type="button" class="button button--secondary" (click)="cancelled.emit()">{{ cancelLabel() }}</button>
          <button type="button" class="button button--primary" [disabled]="busy() || count() === 0" (click)="confirmed.emit({ ignoreLocks: !keepLocks() })">
            @if (busy()) {
              <relay-icon name="loader-circle" class="spin" />
            } @else {
              <relay-icon name="play" />
            }
            {{ action() }}
          </button>
        </div>
      </div>
    </dialog>
  `,
})
export class RuleApplyDialog {
  readonly title = input.required<string>();
  readonly lead = input('');
  readonly scope = input('la regla');
  readonly action = input('Aplicar');
  readonly cancelLabel = input('Cancelar');
  /** undefined while counting; null when the server cannot count. */
  readonly count = input<number | null | undefined>(undefined);
  readonly busy = input(false);
  readonly allowKeepLocks = input(true);
  readonly confirmed = output<{ ignoreLocks: boolean }>();
  readonly cancelled = output<void>();
  protected readonly keepLocks = signal(false);
  protected readonly ready = computed(() => this.count() !== undefined);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.cancelled.emit();
  }
}
