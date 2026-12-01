import { HttpClient } from '@angular/common/http';
import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE, Api, errorMessage } from '../core/api';
import { SettingsAdminApi } from '../pages/settings/admin-api';
import { Icon } from './icon';

/** A receipt or invoice attached to a transaction (list_attachments). */
export interface TransactionAttachment {
  id: string;
  filename: string;
  byte_size: number;
  content_type: string;
}

/** Same limits as Transaction::ALLOWED_CONTENT_TYPES and MAX_ATTACHMENT_SIZE / _PER_TRANSACTION. */
export const ATTACHMENT_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'];
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

/** Why a file cannot be attached, or null when it can. */
export function attachmentProblem(file: Pick<File, 'name' | 'type' | 'size'>, attached: number): string | null {
  if (attached >= MAX_ATTACHMENTS) return `Una transacción admite como mucho ${MAX_ATTACHMENTS} adjuntos`;
  if (!ATTACHMENT_TYPES.includes(file.type)) return `${file.name}: solo se admiten imágenes (JPG, PNG, GIF, WebP) y PDF`;
  if (file.size > MAX_ATTACHMENT_BYTES) return `${file.name}: el máximo son 10 MB por archivo`;
  return null;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024).toLocaleString('es-ES')} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString('es-ES', { maximumFractionDigits: 1 })} MB`;
}

/**
 * Receipts and invoices of a transaction in the drawer: list, upload
 * (images and PDF through /api/v1/files), view, download and delete.
 */
@Component({
  selector: 'relay-transaction-attachments',
  imports: [Icon],
  styles: `
    .att-list { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
    .att-row { display: flex; align-items: center; gap: 10px; padding: 6px 6px 6px 8px; border-radius: 8px; background-color: var(--color-container); }
    .att-kind { display: grid; place-items: center; flex-shrink: 0; width: 32px; height: 32px; border-radius: 8px;
      color: var(--text-secondary); background-color: var(--color-container-inset); }
    .att-kind .icon { width: 16px; height: 16px; }
    .att-text { display: flex; flex: 1; flex-direction: column; min-width: 0; }
    .att-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 0; padding: 0; font: inherit; font-size: 13px;
      font-weight: var(--font-weight-medium); text-align: left; color: var(--text-primary); background: none; cursor: pointer; }
    .att-name:hover { text-decoration: underline; }
    .att-row small { font-size: 12px; color: var(--text-secondary); }
    .att-row .icon-button { width: 28px; height: 28px; }
    .att-row .icon-button .icon { width: 16px; height: 16px; }
    .att-confirm { color: var(--color-destructive); }
    .att-drop { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 12px; border: 1px dashed var(--border-secondary);
      border-radius: 10px; font-size: 13px; color: var(--text-secondary); cursor: pointer; transition: border-color 120ms ease, background-color 120ms ease; }
    .att-drop:hover, .att-drop.dragging { border-color: var(--border-primary); background-color: var(--color-container-hover); }
    .att-drop .icon { width: 16px; height: 16px; }
    .att-drop input { display: none; }
    .att-count { margin-left: auto; text-transform: none; letter-spacing: 0; }
  `,
  template: `
    <section class="txd-card" (dragover)="onDragOver($event)" (dragleave)="dragging.set(false)" (drop)="onDrop($event)">
      <h3 class="txd-card-title">
        <relay-icon name="paperclip" />Adjuntos
        @if (items().length) {
          <span class="att-count">{{ items().length }} / {{ max }}</span>
        }
      </h3>
      @if (error(); as message) {
        <p class="alert alert--error" role="alert">{{ message }}</p>
      }
      @if (loading() && !items().length) {
        <p class="skeleton skeleton-row"></p>
      }
      @if (items().length) {
        <ul class="att-list">
          @for (item of items(); track item.id) {
            <li class="att-row">
              <span class="att-kind" aria-hidden="true"><relay-icon [name]="isImage(item) ? 'image' : 'file-text'" /></span>
              <span class="att-text">
                <button type="button" class="att-name" [title]="'Ver ' + item.filename" (click)="view(item)">{{ item.filename }}</button>
                <small>{{ size(item.byte_size) }}</small>
              </span>
              <button type="button" class="icon-button" title="Ver" [attr.aria-label]="'Ver ' + item.filename" (click)="view(item)">
                <relay-icon name="eye" />
              </button>
              <a class="icon-button" title="Descargar" [attr.aria-label]="'Descargar ' + item.filename" [href]="downloadUrl(item)" [attr.download]="item.filename">
                <relay-icon name="download" />
              </a>
              @if (canDelete()) {
                <button type="button" class="icon-button" [class.att-confirm]="confirming() === item.id" [disabled]="busy()"
                  [title]="confirming() === item.id ? 'Pulsa otra vez para eliminar' : 'Eliminar'"
                  [attr.aria-label]="(confirming() === item.id ? 'Confirmar eliminar ' : 'Eliminar ') + item.filename" (click)="remove(item)">
                  <relay-icon [name]="confirming() === item.id ? 'circle-check' : 'trash-2'" />
                </button>
              }
            </li>
          }
        </ul>
      } @else if (!loading() && !canAttach()) {
        <p class="muted small">Sin adjuntos.</p>
      }
      @if (canAttach() && items().length < max) {
        <label class="att-drop" [class.dragging]="dragging()">
          <input type="file" multiple accept="image/jpeg,image/png,image/gif,image/webp,application/pdf" [disabled]="busy()"
            (change)="pick($any($event.target))" />
          @if (busy()) {
            <relay-icon name="loader-circle" class="spin" />Subiendo…
          } @else {
            <relay-icon name="upload" />Añadir ticket o factura (imagen o PDF, hasta 10 MB)
          }
        </label>
      }
    </section>
  `,
})
export class TransactionAttachments {
  private readonly api = inject(Api);
  private readonly http = inject(HttpClient);
  private readonly uploads = inject(SettingsAdminApi);
  readonly transactionId = input.required<string>();
  /** Annotate permission: add files. */
  readonly canAttach = input(false);
  /** Write permission: remove files. */
  readonly canDelete = input(false);

  protected readonly max = MAX_ATTACHMENTS;
  protected readonly items = signal<TransactionAttachment[]>([]);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly confirming = signal<string | null>(null);
  protected readonly dragging = signal(false);
  private request = 0;
  private loadedId: string | null = null;

  constructor() {
    effect(() => {
      const id = this.transactionId();
      untracked(() => void this.load(id));
    });
  }

  protected isImage(item: TransactionAttachment): boolean {
    return item.content_type.startsWith('image/');
  }

  protected size(bytes: number): string {
    return fileSize(bytes);
  }

  protected downloadUrl(item: TransactionAttachment): string {
    const query = new URLSearchParams({ kind: 'attachment', id: this.transactionId(), attachment_id: item.id });
    return `${API_BASE}/files/download?${query}`;
  }

  /** Opens the file in a new tab (the download endpoint always answers as an attachment). */
  protected async view(item: TransactionAttachment): Promise<void> {
    // Opened before awaiting so pop-up blockers treat it as the user's click.
    const tab = window.open('', '_blank');
    try {
      const blob = await firstValueFrom(this.http.get(this.downloadUrl(item), { responseType: 'blob' }));
      const url = URL.createObjectURL(new Blob([blob], { type: item.content_type }));
      if (tab) tab.location.href = url;
      else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      tab?.close();
      this.error.set(errorMessage(err));
    }
  }

  protected onDragOver(event: DragEvent): void {
    if (!this.canAttach() || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.dragging.set(true);
  }

  protected onDrop(event: DragEvent): void {
    if (!this.canAttach()) return;
    event.preventDefault();
    this.dragging.set(false);
    void this.upload(Array.from(event.dataTransfer?.files ?? []));
  }

  protected pick(input: HTMLInputElement): void {
    const files = Array.from(input.files ?? []);
    input.value = '';
    void this.upload(files);
  }

  private async upload(files: File[]): Promise<void> {
    if (!files.length || this.busy()) return;
    this.error.set(null);
    let attached = this.items().length;
    for (const file of files) {
      const problem = attachmentProblem(file, attached);
      if (problem) {
        this.error.set(problem);
        return;
      }
      attached++;
    }
    const id = this.transactionId();
    this.busy.set(true);
    try {
      for (const file of files) {
        const token = await this.uploads.upload(file);
        await this.api.write('attach_transaction_file', { transaction_id: id, upload_token: token });
      }
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
      await this.load(id);
    }
  }

  protected async remove(item: TransactionAttachment): Promise<void> {
    if (this.confirming() !== item.id) {
      this.confirming.set(item.id);
      return;
    }
    this.confirming.set(null);
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.write('delete_transaction_attachment', { transaction_id: this.transactionId(), attachment_id: item.id });
      this.items.update((items) => items.filter((row) => row.id !== item.id));
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private async load(id: string): Promise<void> {
    const request = ++this.request;
    if (this.loadedId !== id) this.items.set([]);
    this.loadedId = id;
    this.loading.set(true);
    this.confirming.set(null);
    this.error.set(null);
    try {
      const result = await this.api.action<{ data: TransactionAttachment[] }>('list_attachments', { transaction_id: id, per_page: 100 });
      if (request === this.request) this.items.set(result.data);
    } catch (err) {
      if (request === this.request) {
        this.items.set([]);
        this.error.set(errorMessage(err));
      }
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }
}
