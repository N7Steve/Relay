import { Component, type ElementRef, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { isoDate } from '../core/format';
import { BULK_LIMIT, type BulkAttributes, type BulkDeletePreview, type Transaction, Transactions } from '../core/transactions';
import { AGENDA_DIALOG_STYLES } from '../pages/agenda/dialogs';
import { ConfirmDialog } from '../pages/settings/confirm-dialog';
import { type BulkField, type TagMode, canBulkDelete, canBulkEdit, movements, partition, tagUpdateGroups } from './bulk-actions';
import { CategoryPicker, MerchantPicker } from './category-picker';
import { Icon } from './icon';

export type BulkResult =
  | { kind: 'updated'; updates: { ids: string[]; attributes: BulkAttributes }[] }
  | { kind: 'deleted'; ids: string[]; message: string };

const SKIPPED_HINT = 'transferencias, divisiones o cuentas sin permiso de edición';

/** "3 movimientos actualizados" / "1 movimiento actualizado". */
function updatedLabel(count: number): string {
  return `${movements(count)} ${count === 1 ? 'actualizado' : 'actualizados'}`;
}

/** Tags to add, remove or set on every selected movement. */
@Component({
  selector: 'relay-bulk-tags-dialog',
  imports: [Icon],
  styles:
    AGENDA_DIALOG_STYLES +
    `
    .modes { align-self: stretch; }
    .modes button { flex: 1; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; }
    .tag { padding: 3px 10px; border: 1px solid var(--border-primary); border-radius: 999px; font: inherit; font-size: 13px; color: var(--text-secondary); background: none; cursor: pointer; }
    .tag.active { border-color: color-mix(in oklab, var(--tone) 40%, transparent); color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
    .hint { font-size: 13px; color: var(--text-secondary); }
  `,
  template: `
    <dialog #dialog (close)="closed.emit()">
      <div class="dlg-panel">
        <header class="dlg-head">
          <h3>Etiquetas de {{ label() }}</h3>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="dialog.close()"><relay-icon name="x" /></button>
        </header>
        <div class="segmented segmented--small modes" role="radiogroup" aria-label="Cómo aplicar las etiquetas">
          @for (option of modes; track option.value) {
            <button type="button" role="radio" [class.active]="mode() === option.value" [attr.aria-checked]="mode() === option.value"
              (click)="mode.set(option.value)">{{ option.label }}</button>
          }
        </div>
        <p class="hint">{{ hint() }}</p>
        @if (tx.tags().length) {
          <div class="tags">
            @for (tag of tx.tags(); track tag.id) {
              <button type="button" class="tag" [class.active]="picked().has(tag.id)" [attr.aria-pressed]="picked().has(tag.id)"
                [style.--tone]="tag.color || 'var(--text-secondary)'" (click)="toggle(tag.id)">{{ tag.name }}</button>
            }
          </div>
        } @else {
          <p class="hint">No hay etiquetas creadas.</p>
        }
        <footer class="dlg-actions">
          <button type="button" class="button button--secondary" (click)="dialog.close()">Cancelar</button>
          <button type="button" class="button button--primary" [disabled]="!picked().size && mode() !== 'replace'" (click)="apply()">Aplicar</button>
        </footer>
      </div>
    </dialog>
  `,
})
export class BulkTagsDialog {
  protected readonly tx = inject(Transactions);
  readonly label = input.required<string>();
  readonly applied = output<{ tagIds: string[]; mode: TagMode }>();
  readonly closed = output<void>();

  protected readonly modes: { value: TagMode; label: string }[] = [
    { value: 'add', label: 'Añadir' },
    { value: 'remove', label: 'Quitar' },
    { value: 'replace', label: 'Reemplazar' },
  ];
  protected readonly mode = signal<TagMode>('add');
  protected readonly picked = signal(new Set<string>());
  protected readonly hint = computed(() => {
    switch (this.mode()) {
      case 'add':
        return 'Se añaden a las etiquetas que ya tenga cada movimiento.';
      case 'remove':
        return 'Se quitan de los movimientos que las tengan.';
      default:
        return 'Cada movimiento se queda solo con estas (ninguna marcada las borra todas).';
    }
  });
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected toggle(id: string): void {
    this.picked.update((ids) => {
      const next = new Set(ids);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected apply(): void {
    this.applied.emit({ tagIds: [...this.picked()], mode: this.mode() });
    this.dialog().nativeElement.close();
  }
}

/** Description, date and notes for every selected movement; empty fields stay as they are. */
@Component({
  selector: 'relay-bulk-edit-dialog',
  imports: [FormsModule, Icon],
  styles: AGENDA_DIALOG_STYLES + `.hint { font-size: 13px; color: var(--text-secondary); }`,
  template: `
    <dialog #dialog (close)="closed.emit()">
      <form class="dlg-panel" (ngSubmit)="apply()">
        <header class="dlg-head">
          <h3>Editar {{ label() }}</h3>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="dialog.close()"><relay-icon name="x" /></button>
        </header>
        <p class="hint">Solo se cambian los campos que rellenes.</p>
        @if (error(); as message) {
          <p class="alert alert--error" role="alert">{{ message }}</p>
        }
        <label class="form-field">
          <span class="form-field__label">Descripción</span>
          <input class="form-field__input" name="name" placeholder="Sin cambios" [(ngModel)]="name" />
        </label>
        <label class="form-field">
          <span class="form-field__label">Fecha</span>
          <input class="form-field__input" type="date" name="date" [max]="today()" [(ngModel)]="date" />
        </label>
        <label class="form-field">
          <span class="form-field__label">Notas</span>
          <textarea class="form-field__input" name="notes" rows="3" placeholder="Sin cambios" [disabled]="clearNotes" [(ngModel)]="notes"></textarea>
        </label>
        <label class="toggle">
          <input type="checkbox" name="clear" [(ngModel)]="clearNotes" />
          <span><strong>Borrar las notas</strong><small class="muted">Deja los movimientos sin notas.</small></span>
        </label>
        <footer class="dlg-actions">
          <button type="button" class="button button--secondary" (click)="dialog.close()">Cancelar</button>
          <button type="submit" class="button button--primary">Aplicar</button>
        </footer>
      </form>
    </dialog>
  `,
})
export class BulkEditDialog {
  readonly label = input.required<string>();
  readonly today = input.required<string>();
  readonly applied = output<BulkAttributes>();
  readonly closed = output<void>();

  protected name = '';
  protected date = '';
  protected notes = '';
  protected clearNotes = false;
  protected readonly error = signal<string | null>(null);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected apply(): void {
    const attributes: BulkAttributes = {};
    if (this.name.trim()) attributes.name = this.name.trim();
    if (this.date) attributes.date = this.date;
    if (this.clearNotes) attributes.notes = '';
    else if (this.notes.trim()) attributes.notes = this.notes.trim();
    if (!Object.keys(attributes).length) {
      this.error.set('Rellena al menos un campo');
      return;
    }
    this.applied.emit(attributes);
    this.dialog().nativeElement.close();
  }
}

/**
 * Sticky bar under the activity feed while movements are selected: category,
 * merchant, tags, description/date/notes and deletion for all of them at once
 * (bulk_update_transactions, preview_bulk_delete_transactions and
 * bulk_delete_transactions). Rows a change cannot apply to are skipped and
 * counted in the result.
 */
@Component({
  selector: 'relay-bulk-bar',
  imports: [BulkEditDialog, BulkTagsDialog, CategoryPicker, ConfirmDialog, Icon, MerchantPicker],
  host: { class: 'bulk-host' },
  styles: `
    :host { position: sticky; bottom: 16px; z-index: 30; display: block; margin-top: 16px; }
    .bulk { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 10px 12px; border-radius: var(--radius-xl);
      background-color: var(--color-container); box-shadow: var(--shadow-xl), var(--shadow-border-xs); animation: pop 140ms ease-out; }
    .bulk-count { display: flex; align-items: center; gap: 4px; font-size: 14px; white-space: nowrap; }
    .bulk-count strong { font-weight: var(--font-weight-semibold); }
    .bulk-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }
    .bulk-actions .button { display: inline-flex; align-items: center; gap: 6px; }
    .bulk-actions .icon { width: 15px; height: 15px; }
    .bulk-status { flex-basis: 100%; display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; color: var(--text-secondary); }
    .bulk-status .icon { width: 14px; height: 14px; }
    .bulk-status--error { color: var(--color-destructive); }
    @media (max-width: 640px) {
      .bulk-label { display: none; }
      .bulk-actions { margin-left: 0; }
    }
  `,
  template: `
    <div class="bulk" role="toolbar" aria-label="Acciones con los movimientos seleccionados">
      <span class="bulk-count">
        <button type="button" class="icon-button" title="Quitar la selección" aria-label="Quitar la selección" (click)="cleared.emit()">
          <relay-icon name="x" />
        </button>
        <strong>{{ selection().length.toLocaleString('es-ES') }}</strong>{{ selection().length === 1 ? 'seleccionado' : 'seleccionados' }}
      </span>
      <div class="bulk-actions">
        <button #categoryTrigger type="button" class="button button--secondary button--small" [disabled]="busy() || !editable('category_id')"
          title="Cambiar la categoría" [attr.aria-expanded]="picking() === 'category'" (click)="togglePicker('category')">
          <relay-icon name="shapes" /><span class="bulk-label">Categoría</span>
        </button>
        <button #merchantTrigger type="button" class="button button--secondary button--small" [disabled]="busy() || !editable('merchant_id')"
          title="Cambiar el comercio" [attr.aria-expanded]="picking() === 'merchant'" (click)="togglePicker('merchant')">
          <relay-icon name="store" /><span class="bulk-label">Comercio</span>
        </button>
        <button type="button" class="button button--secondary button--small" [disabled]="busy() || !editable('tag_ids')" title="Etiquetas"
          (click)="dialog.set('tags')">
          <relay-icon name="tags" /><span class="bulk-label">Etiquetas</span>
        </button>
        <button type="button" class="button button--secondary button--small" [disabled]="busy() || !editable('notes')"
          title="Descripción, fecha y notas" (click)="dialog.set('edit')">
          <relay-icon name="pencil-line" /><span class="bulk-label">Editar</span>
        </button>
        <button type="button" class="button button--outline-danger button--small" [disabled]="busy() || !deletable().length" title="Eliminar"
          (click)="prepareDelete()">
          <relay-icon name="trash-2" /><span class="bulk-label">Eliminar</span>
        </button>
      </div>
      @if (busy()) {
        <p class="bulk-status" aria-live="polite"><relay-icon name="loader-circle" class="spin" />{{ busyText() }}</p>
      } @else if (notice(); as message) {
        <p class="bulk-status" [class.bulk-status--error]="message.error" aria-live="polite">
          <relay-icon [name]="message.error ? 'circle-alert' : 'circle-check'" />{{ message.text }}
        </p>
      }
    </div>

    @if (picking() === 'category') {
      <relay-category-picker [anchor]="categoryTrigger" (picked)="apply({ category_id: $event })" (closed)="picking.set(null)" />
    }
    @if (picking() === 'merchant') {
      <relay-merchant-picker [anchor]="merchantTrigger" (picked)="apply({ merchant_id: $event })" (closed)="picking.set(null)" />
    }
    @if (dialog() === 'tags') {
      <relay-bulk-tags-dialog [label]="selectionLabel()" (applied)="applyTags($event.tagIds, $event.mode)" (closed)="dialog.set(null)" />
    }
    @if (dialog() === 'edit') {
      <relay-bulk-edit-dialog [label]="selectionLabel()" [today]="today" (applied)="apply($event)" (closed)="dialog.set(null)" />
    }
    @if (deleting(); as preview) {
      <relay-settings-confirm [title]="'¿Eliminar ' + movementsLabel(preview.movement_count) + '?'" [body]="deleteBody(preview)"
        action="Eliminar" [busy]="busy()" (confirmed)="confirmDelete(preview)" (cancelled)="deleting.set(null)" />
    }
  `,
})
export class BulkBar {
  private readonly tx = inject(Transactions);
  private readonly finance = inject(Finance);
  readonly selection = input.required<Transaction[]>();
  protected readonly today = isoDate(new Date());
  readonly changed = output<BulkResult>();
  readonly cleared = output<void>();

  protected readonly picking = signal<'category' | 'merchant' | null>(null);
  protected readonly dialog = signal<'tags' | 'edit' | null>(null);
  protected readonly deleting = signal<BulkDeletePreview | null>(null);
  protected readonly busy = signal(false);
  protected readonly busyText = signal('');
  protected readonly notice = signal<{ text: string; error: boolean } | null>(null);
  private deleteIds: string[] = [];

  protected readonly selectionLabel = computed(() => movements(this.selection().length));
  protected readonly deletable = computed(() => partition(this.selection(), (row) => canBulkDelete(row, (id) => this.canWrite(id))).eligible);

  protected editable(field: BulkField): boolean {
    return this.selection().some((row) => canBulkEdit(row, field));
  }

  protected movementsLabel(count: number): string {
    return movements(count);
  }

  protected togglePicker(kind: 'category' | 'merchant'): void {
    this.picking.set(this.picking() === kind ? null : kind);
  }

  /** The same attributes on every selected movement that accepts them. */
  protected async apply(attributes: BulkAttributes): Promise<void> {
    const fields = Object.keys(attributes) as BulkField[];
    const { eligible, skipped } = partition(this.selection(), (row) => fields.every((field) => canBulkEdit(row, field)));
    if (!eligible.length) {
      this.notice.set({ text: `Ninguno de los movimientos seleccionados admite este cambio (${SKIPPED_HINT}).`, error: true });
      return;
    }
    const ids = eligible.map((row) => row.id);
    await this.run(`Actualizando ${movements(ids.length)}…`, async () => {
      const updated = await this.tx.bulkUpdate(ids, attributes);
      this.changed.emit({ kind: 'updated', updates: [{ ids, attributes }] });
      return this.summary(updated, skipped.length);
    });
  }

  /** Adding or removing tags is one update per resulting set of tags. */
  protected async applyTags(tagIds: string[], mode: TagMode): Promise<void> {
    const { eligible, skipped } = partition(this.selection(), (row) => canBulkEdit(row, 'tag_ids'));
    const groups = tagUpdateGroups(eligible, tagIds, mode);
    if (!eligible.length) {
      this.notice.set({ text: `Ninguno de los movimientos seleccionados admite etiquetas (${SKIPPED_HINT}).`, error: true });
      return;
    }
    if (!groups.length) {
      this.notice.set({ text: 'Las etiquetas ya estaban así; no hay nada que cambiar.', error: false });
      return;
    }
    await this.run(`Actualizando etiquetas…`, async () => {
      const updates: { ids: string[]; attributes: BulkAttributes }[] = [];
      let updated = 0;
      try {
        for (const group of groups) {
          updated += await this.tx.bulkUpdate(group.ids, { tag_ids: group.tagIds });
          updates.push({ ids: group.ids, attributes: { tag_ids: group.tagIds } });
        }
      } finally {
        if (updates.length) this.changed.emit({ kind: 'updated', updates });
      }
      return this.summary(updated, skipped.length);
    });
  }

  /** Asks the API what the deletion takes with it before confirming. */
  protected async prepareDelete(): Promise<void> {
    const rows = this.deletable();
    if (rows.length > BULK_LIMIT) {
      this.notice.set({ text: `Elimina como mucho ${BULK_LIMIT} movimientos a la vez.`, error: true });
      return;
    }
    this.deleteIds = rows.map((row) => row.id);
    await this.run('Comprobando qué se eliminará…', async () => {
      this.deleting.set(await this.tx.previewBulkDelete(this.deleteIds));
      return null;
    });
  }

  protected deleteBody(preview: BulkDeletePreview): string {
    const skipped = this.selection().length - this.deleteIds.length;
    const parts = ['Se borrarán de sus cuentas y se recalcularán los saldos.'];
    if (preview.transfer_count) {
      parts.push(
        `Incluye ${preview.transfer_count === 1 ? 'una transferencia' : `${preview.transfer_count} transferencias`}: se borran sus dos movimientos.`,
      );
    }
    if (preview.movement_count > this.deleteIds.length && !preview.transfer_count) {
      parts.push('Incluye las partes de los movimientos divididos.');
    }
    if (skipped > 0) parts.push(`${movements(skipped)} de la selección no se pueden eliminar y se quedan como están.`);
    return parts.join(' ');
  }

  protected async confirmDelete(preview: BulkDeletePreview): Promise<void> {
    await this.run(`Eliminando ${movements(preview.movement_count)}…`, async () => {
      const result = await this.tx.bulkDelete(this.deleteIds, preview.preview_token);
      this.deleting.set(null);
      const ids = [...new Set([...this.deleteIds, ...preview.movements.map((movement) => movement.transaction_id)])];
      const count = result.deleted_movements;
      const message = `${movements(count)} ${count === 1 ? 'eliminado' : 'eliminados'}`;
      this.changed.emit({ kind: 'deleted', ids, message });
      return message;
    });
  }

  private summary(updated: number, skipped: number): string {
    const text = updatedLabel(updated);
    return skipped ? `${text} · ${movements(skipped)} sin cambiar (${SKIPPED_HINT})` : text;
  }

  private canWrite(accountId: string): boolean {
    const account = this.finance.allAccounts().find((item) => item.id === accountId);
    // Unknown accounts (not loaded yet) are left to the API to decide.
    return account ? account.capabilities.write : true;
  }

  private async run(text: string, action: () => Promise<string | null>): Promise<void> {
    this.busy.set(true);
    this.busyText.set(text);
    this.notice.set(null);
    try {
      const message = await action();
      if (message) this.notice.set({ text: message, error: false });
    } catch (err) {
      this.notice.set({ text: errorMessage(err), error: true });
    } finally {
      this.busy.set(false);
    }
  }
}
