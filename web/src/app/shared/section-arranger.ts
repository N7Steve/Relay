import { Component, DestroyRef, type ElementRef, Injector, afterNextRender, computed, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { Icon } from './icon';
import { moveItem } from './section-order';

export interface ArrangeItem {
  key: string;
  title: string;
  icon: string;
  /** Icon colour (a CSS colour or variable). */
  tone?: string;
}

export interface ArrangeResult {
  order: string[];
  hidden: string[];
}

/**
 * "Organizar" mode of a page: its sections as a compact list to reorder by
 * dragging the handle (mouse, touch or pen), with the keyboard (Space or Enter
 * grabs, arrows move, Space/Enter drops, Escape cancels) or with the up and
 * down buttons; optionally hides sections too. Nothing is saved until
 * "Guardar".
 */
@Component({
  selector: 'relay-section-arranger',
  imports: [Icon],
  styles: `
    :host { display: block; }
    .arranger { display: flex; flex-direction: column; gap: 14px; padding: 16px; border-radius: var(--radius-xl, 16px);
      background-color: var(--color-container); box-shadow: var(--shadow-border-xs), 0 0 0 2px color-mix(in oklab, var(--color-indigo-500) 35%, transparent);
      animation: arranger-in 180ms ease-out; }
    @keyframes arranger-in { from { opacity: 0; transform: translateY(6px); } }
    .top { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 10px 16px; }
    .top div { flex: 1; min-width: 14rem; }
    h2 { font-size: 16px; font-weight: var(--font-weight-semibold); }
    .top p { margin-top: 2px; font-size: 12.5px; color: var(--text-secondary); }
    ol { position: relative; display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 12px;
      background-color: var(--color-surface-inset); touch-action: pan-y; }
    li.lifted { position: relative; z-index: 2; box-shadow: var(--shadow-lg, 0 8px 24px rgb(0 0 0 / 0.18)); background-color: var(--color-container);
      outline: 2px solid var(--color-indigo-500); }
    li.off .name, li.off .glyph { opacity: 0.45; }
    .grip { display: grid; place-items: center; width: 30px; height: 34px; padding: 0; border: 0; border-radius: 8px; color: var(--text-subdued);
      background: none; cursor: grab; touch-action: none; }
    .grip:hover, .grip[aria-pressed='true'] { color: var(--text-primary); background-color: var(--color-surface-hover); }
    li.lifted .grip { cursor: grabbing; }
    .glyph { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; font-size: 15px;
      color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent); }
    .name { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 14px; font-weight: var(--font-weight-medium); }
    .name span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .name small { flex-shrink: 0; padding: 1px 7px; border-radius: 999px; font-size: 11px; color: var(--text-secondary); background-color: var(--color-container); }
    .actions { display: flex; align-items: center; gap: 2px; }
    .actions .icon-button:disabled { opacity: 0.35; cursor: default; }
    .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .foot .spacer { flex: 1; }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    @media (prefers-reduced-motion: reduce) { .arranger { animation: none; } }
  `,
  template: `
    <div class="arranger" role="region" [attr.aria-label]="heading()">
      <div class="top">
        <div>
          <h2>{{ heading() }}</h2>
          <p id="arranger-help">Arrastra el asa <relay-icon name="grip-vertical" /> o usa las flechas para cambiar el orden.
            Con el teclado: Espacio para coger una sección, flechas para moverla y Espacio para soltarla.@if (allowHide()) { El ojo la muestra u oculta.}</p>
        </div>
      </div>
      <ol #list>
        @for (key of order(); track key; let first = $first, last = $last) {
          @let item = byKey().get(key)!;
          <li [attr.data-key]="key" [class.lifted]="lifted() === key" [class.off]="hiddenKeys().has(key)">
            <button type="button" class="grip" aria-describedby="arranger-help" [attr.aria-pressed]="grabbed() === key"
              [attr.aria-label]="'Mover ' + item.title" (pointerdown)="dragStart($event, key)" (keydown)="gripKey($event, key)" (blur)="drop(false)">
              <relay-icon name="grip-vertical" />
            </button>
            <span class="glyph" aria-hidden="true" [style.--tone]="item.tone || 'var(--text-secondary)'"><relay-icon [name]="item.icon" /></span>
            <span class="name"><span>{{ item.title }}</span>@if (hiddenKeys().has(key)) {<small>Oculta</small>}</span>
            <span class="actions">
              @if (allowHide()) {
                <button type="button" class="icon-button" data-role="eye" [attr.aria-pressed]="!hiddenKeys().has(key)"
                  [attr.aria-label]="(hiddenKeys().has(key) ? 'Mostrar ' : 'Ocultar ') + item.title" [title]="hiddenKeys().has(key) ? 'Mostrar' : 'Ocultar'"
                  (click)="toggleHidden(key)"><relay-icon [name]="hiddenKeys().has(key) ? 'eye-off' : 'eye'" /></button>
              }
              <button type="button" class="icon-button" data-role="up" [disabled]="first" [attr.aria-label]="'Subir ' + item.title" title="Subir"
                (click)="step(key, -1, 'up')"><relay-icon name="arrow-up" /></button>
              <button type="button" class="icon-button" data-role="down" [disabled]="last" [attr.aria-label]="'Bajar ' + item.title" title="Bajar"
                (click)="step(key, 1, 'down')"><relay-icon name="arrow-down" /></button>
            </span>
          </li>
        }
      </ol>
      <p class="sr" aria-live="assertive">{{ announcement() }}</p>
      <div class="foot">
        <button type="button" class="button button--outline button--small" [disabled]="isDefault()" (click)="reset()"><relay-icon name="rotate-ccw" />Restablecer</button>
        <span class="spacer"></span>
        <button type="button" class="button button--outline button--small" [disabled]="saving()" (click)="cancelled.emit()">Cancelar</button>
        <button type="button" class="button button--primary button--small" [disabled]="saving() || !changed()" (click)="saved.emit(result())">
          <relay-icon [name]="saving() ? 'loader-circle' : 'check'" [class.spin]="saving()" />Guardar</button>
      </div>
    </div>
  `,
})
export class SectionArranger {
  private readonly injector = inject(Injector);
  readonly heading = input('Organizar secciones');
  /** Sections in their current order. */
  readonly items = input.required<ArrangeItem[]>();
  /** Keys in their default order, for "Restablecer". */
  readonly defaults = input.required<string[]>();
  readonly hidden = input<string[]>([]);
  readonly allowHide = input(false);
  readonly saving = input(false);
  readonly saved = output<ArrangeResult>();
  readonly cancelled = output<void>();

  private readonly list = viewChild<ElementRef<HTMLOListElement>>('list');
  protected readonly byKey = computed(() => new Map(this.items().map((item) => [item.key, item])));
  private readonly initial = computed(() => this.items().map((item) => item.key));
  protected readonly order = linkedSignal(() => this.initial());
  protected readonly hiddenKeys = linkedSignal(() => new Set(this.hidden()));
  /** Section held with the keyboard, and the order before it was grabbed. */
  protected readonly grabbed = signal<string | null>(null);
  private grabOrder: string[] = [];
  /** Section being dragged with a pointer. */
  protected readonly lifted = signal<string | null>(null);
  protected readonly announcement = signal('');
  private drag: { key: string; row: HTMLElement; offset: number; pointer: number } | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.dragEnd());
  }

  protected readonly changed = computed(
    () => this.order().join() !== this.initial().join() || [...this.hiddenKeys()].sort().join() !== [...this.hidden()].sort().join(),
  );
  protected readonly isDefault = computed(() => {
    const keys = new Set(this.initial());
    return this.order().join() === this.defaults().filter((key) => keys.has(key)).join() && this.hiddenKeys().size === 0;
  });

  protected result(): ArrangeResult {
    return { order: this.order(), hidden: this.order().filter((key) => this.hiddenKeys().has(key)) };
  }

  protected reset(): void {
    const keys = new Set(this.initial());
    this.animate(() => this.order.set(this.defaults().filter((key) => keys.has(key))));
    this.hiddenKeys.set(new Set());
    this.say('Orden predeterminado restablecido.');
  }

  protected toggleHidden(key: string): void {
    const next = new Set(this.hiddenKeys());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.hiddenKeys.set(next);
    this.say(`${this.title(key)}: ${next.has(key) ? 'oculta' : 'visible'}.`);
  }

  /** Up/down buttons; focus stays on the same button of the moved row. */
  protected step(key: string, delta: -1 | 1, role: 'up' | 'down' | 'grip'): void {
    const from = this.order().indexOf(key);
    const to = from + delta;
    if (to < 0 || to >= this.order().length) return;
    this.animate(() => this.order.set(moveItem(this.order(), from, to)));
    this.say(`${this.title(key)}: posición ${to + 1} de ${this.order().length}.`);
    this.refocus(key, role);
  }

  // ── Keyboard ─────────────────────────────────────────────────

  protected gripKey(event: KeyboardEvent, key: string): void {
    const held = this.grabbed() === key;
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (held) this.drop(true);
      else {
        this.grabbed.set(key);
        this.grabOrder = this.order();
        this.say(`${this.title(key)} cogida, posición ${this.order().indexOf(key) + 1} de ${this.order().length}. Usa las flechas y Espacio para soltarla.`);
      }
    } else if (held && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      this.step(key, event.key === 'ArrowUp' ? -1 : 1, 'grip');
    } else if (held && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.animate(() => this.order.set(this.grabOrder));
      this.grabbed.set(null);
      this.say('Movimiento cancelado.');
      this.refocus(key, 'grip');
    }
  }

  /** Releases the keyboard grab (blur keeps the new place silently). */
  protected drop(announce: boolean): void {
    const key = this.grabbed();
    if (!key) return;
    // Moving the row re-inserts its node, which blurs the grip: that is not a drop.
    if (!announce && this.moving) return;
    this.grabbed.set(null);
    if (announce) this.say(`${this.title(key)} soltada en la posición ${this.order().indexOf(key) + 1}.`);
  }

  // ── Pointer dragging ─────────────────────────────────────────

  protected dragStart(event: PointerEvent, key: string): void {
    if (event.button !== 0 || this.drag) return;
    const grip = event.currentTarget as HTMLElement;
    const row = grip.closest('li') as HTMLElement;
    event.preventDefault();
    this.drag = { key, row, offset: event.clientY - row.getBoundingClientRect().top, pointer: event.pointerId };
    this.lifted.set(key);
    // Listened on the window: reordering moves the row's node, which would drop a pointer capture.
    addEventListener('pointermove', this.onMove);
    addEventListener('pointerup', this.onEnd);
    addEventListener('pointercancel', this.onEnd);
  }

  private readonly onMove = (event: PointerEvent) => this.dragMove(event);
  private readonly onEnd = (event: PointerEvent) => {
    if (event.pointerId === this.drag?.pointer) this.dragEnd();
  };

  private dragMove(event: PointerEvent): void {
    const drag = this.drag;
    const list = this.list()?.nativeElement;
    if (!drag || !list || event.pointerId !== drag.pointer) return;
    const listTop = list.getBoundingClientRect().top;
    const top = event.clientY - drag.offset;
    const middle = top + drag.row.offsetHeight / 2;
    const others = [...list.children].filter((row) => row !== drag.row) as HTMLElement[];
    const target = others.filter((row) => listTop + row.offsetTop + row.offsetHeight / 2 < middle).length;
    const from = this.order().indexOf(drag.key);
    if (target !== from) {
      this.animate(() => this.order.set(moveItem(this.order(), from, target)), drag.key);
    }
    this.follow(top);
    // After the move re-renders, the row has a new resting place.
    if (target !== from) afterNextRender(() => this.follow(top), { injector: this.injector });
  }

  private dragEnd(): void {
    const drag = this.drag;
    removeEventListener('pointermove', this.onMove);
    removeEventListener('pointerup', this.onEnd);
    removeEventListener('pointercancel', this.onEnd);
    if (!drag) return;
    this.drag = null;
    const offset = drag.row.style.transform;
    drag.row.style.transform = '';
    if (offset && !reducedMotion()) {
      drag.row.animate([{ transform: offset }, { transform: 'translateY(0)' }], { duration: 160, easing: 'ease-out' });
    }
    this.lifted.set(null);
    this.say(`${this.title(drag.key)} en la posición ${this.order().indexOf(drag.key) + 1} de ${this.order().length}.`);
  }

  /** Keeps the dragged row under the pointer, wherever its resting place is. */
  private follow(top: number): void {
    const drag = this.drag;
    const list = this.list()?.nativeElement;
    if (!drag || !list) return;
    const rest = list.getBoundingClientRect().top + drag.row.offsetTop;
    drag.row.style.transform = `translateY(${Math.round(top - rest)}px)`;
  }

  // ── Helpers ──────────────────────────────────────────────────

  private moving = false;

  /** Applies an order change and slides the other rows to their new places (FLIP). */
  private animate(change: () => void, skip?: string): void {
    const list = this.list()?.nativeElement;
    this.moving = true;
    if (!list || reducedMotion()) {
      change();
      afterNextRender(() => (this.moving = false), { injector: this.injector });
      return;
    }
    const before = new Map<string, number>();
    for (const row of [...list.children] as HTMLElement[]) before.set(row.dataset['key'] ?? '', row.getBoundingClientRect().top);
    change();
    afterNextRender(
      () => {
        this.moving = false;
        for (const row of [...list.children] as HTMLElement[]) {
          const key = row.dataset['key'] ?? '';
          const old = before.get(key);
          if (key === skip || old === undefined) continue;
          for (const running of row.getAnimations()) running.cancel();
          const delta = old - row.getBoundingClientRect().top;
          if (Math.abs(delta) < 1) continue;
          row.animate([{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }], {
            duration: 220,
            easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
          });
        }
      },
      { injector: this.injector },
    );
  }

  private refocus(key: string, role: 'up' | 'down' | 'grip'): void {
    afterNextRender(
      () => {
        const row = this.list()?.nativeElement.querySelector<HTMLElement>(`li[data-key="${CSS.escape(key)}"]`);
        const selector = role === 'grip' ? '.grip' : `[data-role="${role}"]`;
        const target = row?.querySelector<HTMLButtonElement>(selector);
        (target && !target.disabled ? target : row?.querySelector<HTMLElement>('.grip'))?.focus();
      },
      { injector: this.injector },
    );
  }

  private title(key: string): string {
    return this.byKey().get(key)?.title ?? key;
  }

  private say(text: string): void {
    // Same text twice still has to be read out.
    this.announcement.set(this.announcement() === text ? `${text} ` : text);
  }
}

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
