import { Component, computed, effect, inject, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { errorMessage } from '../../core/api';
import { Finance } from '../../core/finance';
import { Icon } from '../../shared/icon';
import { SettingsAdminApi, downloadText } from '../settings/admin-api';
import { SECTION_STYLES } from '../settings/shared';
import { Callout, CardHead, toneVar } from '../settings/ui';
import { CSV_TEMPLATE_TYPES, IMPORT_TYPES, type ImportTypeInfo, ImportsApi, detectSeparator, importTypeInfo, presetType } from './api';

const GROUPS: { id: ImportTypeInfo['group']; label: string; hint: string }[] = [
  { id: 'csv', label: 'Desde un archivo CSV', hint: 'Exportaciones de tu banco u hojas de cálculo' },
  { id: 'apps', label: 'Desde otras aplicaciones', hint: 'Formatos de Mint, Actual, YNAB y QIF' },
  { id: 'backup', label: 'Copia de seguridad', hint: 'Restaurar datos exportados por Relay' },
];

/**
 * Step zero of an import: pick what you are importing, then drop the file
 * (or paste CSV text). Creates the import with start_import and hands its id
 * back so the wizard can continue.
 */
@Component({
  selector: 'relay-new-import',
  imports: [FormsModule, Icon, CardHead, Callout],
  styles: [
    SECTION_STYLES,
    `
      .types { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
      .type {
        display: flex; align-items: flex-start; gap: 12px; padding: 14px; border: 0; border-radius: 12px; text-align: left;
        color: var(--text-primary); background-color: var(--color-container); box-shadow: var(--shadow-border-xs); cursor: pointer;
        transition: box-shadow 120ms ease, transform 120ms ease;
      }
      .type:hover:not(:disabled) { box-shadow: 0 0 0 1px color-mix(in oklab, var(--tone) 45%, transparent), var(--shadow-sm); transform: translateY(-1px); }
      .type[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--tone); background-color: color-mix(in oklab, var(--tone) 6%, var(--color-container)); }
      .type:disabled { cursor: not-allowed; opacity: 0.55; }
      .type-icon { display: grid; place-items: center; flex-shrink: 0; width: 38px; height: 38px; border-radius: 11px; font-size: 19px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 13%, transparent); }
      .type-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .type-text strong { font-size: 14px; font-weight: var(--font-weight-semibold); }
      .type-text small { font-size: 12.5px; line-height: 1.35; color: var(--text-secondary); }
      .drop {
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-height: 190px; padding: 24px;
        border: 2px dashed color-mix(in oklab, var(--tone) 35%, var(--border-secondary)); border-radius: 14px; text-align: center;
        background-color: color-mix(in oklab, var(--tone) 4%, transparent); cursor: pointer; transition: background-color 120ms ease, border-color 120ms ease;
      }
      .drop.over { border-color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
      .drop-icon { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 16px; font-size: 24px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, var(--color-container)); }
      .drop strong { font-size: 15px; font-weight: var(--font-weight-semibold); }
      .drop small { font-size: 12.5px; color: var(--text-secondary); }
      .file-chip { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 999px; font-size: 13px;
        font-weight: var(--font-weight-medium); background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
      .modes { display: inline-flex; gap: 2px; padding: 3px; border-radius: 10px; background-color: var(--color-surface-inset); align-self: flex-start; }
      .modes button { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border: 0; border-radius: 8px; font-size: 13px;
        color: var(--text-secondary); background-color: transparent; cursor: pointer; }
      .modes button[aria-pressed='true'] { color: var(--text-primary); font-weight: var(--font-weight-medium); background-color: var(--color-container);
        box-shadow: var(--shadow-border-xs); }
      textarea.paste { width: 100%; min-height: 190px; padding: 12px; border: 1px solid var(--border-secondary); border-radius: 12px;
        font-family: var(--font-mono); font-size: 12.5px; color: var(--text-primary); background-color: var(--color-container); resize: vertical; }
      .bottom { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .options { display: flex; gap: 12px; flex-wrap: wrap; flex: 1; }
      .options .form-field { min-width: 200px; flex: 1; }
      .group-hint { margin-left: 4px; font-weight: normal; text-transform: none; letter-spacing: 0; color: var(--text-subdued); }
      .sample { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--text-secondary); }
    `,
  ],
  template: `
    @for (group of groups; track group.id) {
      <p class="group-label">{{ group.label }}<span class="group-hint">· {{ group.hint }}</span></p>
      <div class="types" role="group" [attr.aria-label]="group.label">
        @for (option of typesIn(group.id); track option.type) {
          <button type="button" class="type" [style.--tone]="tone(option)" [attr.aria-pressed]="selected()?.type === option.type"
            [disabled]="option.needsAccounts && !hasAccounts()" [title]="option.needsAccounts && !hasAccounts() ? 'Crea antes una cuenta' : ''"
            (click)="select(option)">
            <span class="type-icon" aria-hidden="true"><relay-icon [name]="option.icon" /></span>
            <span class="type-text"><strong>{{ option.label }}</strong><small>{{ option.hint }}</small></span>
          </button>
        }
      </div>
    }

    @if (selected(); as option) {
      <section class="card" [style.--tone]="tone(option)">
        <relay-card-head [icon]="option.icon" [tone]="option.tone" [title]="'Archivo de ' + option.label.toLowerCase()"
          subtitle="Arrástralo aquí o elígelo; también puedes pegar el contenido de un CSV.">
          @if (isCsv(option)) {
            <div class="modes" role="group" aria-label="Cómo añadir los datos">
              <button type="button" [attr.aria-pressed]="mode() === 'file'" (click)="mode.set('file')"><relay-icon name="upload" />Archivo</button>
              <button type="button" [attr.aria-pressed]="mode() === 'paste'" (click)="mode.set('paste')"><relay-icon name="notebook-pen" />Pegar texto</button>
            </div>
          }
        </relay-card-head>

        @if (mode() === 'file' || !isCsv(option)) {
          <label class="drop" [class.over]="dragging()" (dragover)="$event.preventDefault(); dragging.set(true)" (dragleave)="dragging.set(false)"
            (drop)="onDrop($event)">
            <input type="file" hidden [accept]="option.accept" (change)="onPick($event)" />
            <span class="drop-icon" aria-hidden="true"><relay-icon name="upload" /></span>
            @if (file(); as chosen) {
              <span class="file-chip"><relay-icon name="file-up" />{{ chosen.name }} · {{ size(chosen.size) }}</span>
              <small>Pulsa para elegir otro archivo</small>
            } @else {
              <strong>Suelta el archivo aquí</strong>
              <small>o pulsa para buscarlo · {{ option.accept.replaceAll(',', ' ') }} · máx. 10 MB</small>
            }
          </label>
        } @else {
          <textarea class="paste" aria-label="Contenido CSV" placeholder="fecha;concepto;importe&#10;2026-11-01;Mercadona;-45,20"
            [ngModel]="pasted()" (ngModelChange)="onPaste($event)"></textarea>
        }

        <div class="bottom">
          <div class="options">
            @if (option.needsAccounts && option.type !== 'QifImport') {
              <label class="form-field">
                <span class="form-field__label">Cuenta de destino</span>
                <select class="form-field__input" [ngModel]="accountId()" (ngModelChange)="accountId.set($event)">
                  <option value="">Indicada en una columna del archivo</option>
                  @for (account of accounts(); track account.id) {
                    <option [value]="account.id">{{ account.name }}</option>
                  }
                </select>
              </label>
            }
            @if (option.type === 'QifImport') {
              <label class="form-field">
                <span class="form-field__label">Cuenta de destino</span>
                <select class="form-field__input" [ngModel]="accountId()" (ngModelChange)="accountId.set($event)">
                  @for (account of accounts(); track account.id) {
                    <option [value]="account.id">{{ account.name }}</option>
                  }
                </select>
              </label>
            }
            @if (isCsv(option)) {
              <label class="form-field">
                <span class="form-field__label">Separador</span>
                <select class="form-field__input" [ngModel]="separator()" (ngModelChange)="separator.set($event)">
                  <option value=",">Coma ( , )</option>
                  <option value=";">Punto y coma ( ; )</option>
                </select>
              </label>
            }
          </div>
          <button type="button" class="button button--primary" [disabled]="busy() || !ready()" (click)="start(option)">
            <relay-icon [name]="busy() ? 'loader-circle' : 'arrow-right'" [class.spin]="busy()" />{{ busy() ? 'Subiendo…' : 'Subir y continuar' }}
          </button>
        </div>
        @if (hasTemplate(option)) {
          <p class="sample">
            <button type="button" class="link-button" [disabled]="downloading()" (click)="downloadSample(option)">
              <relay-icon [name]="downloading() ? 'loader-circle' : 'download'" [class.spin]="downloading()" />Descargar CSV de ejemplo</button>
            para ver el formato esperado.
          </p>
        }
        @if (option.type === 'RelayImport') {
          <relay-callout kind="warning">Restaurar una copia completa solo es posible en un hogar vacío (sin cuentas, objetivos, presupuestos ni reglas).</relay-callout>
        }
        @if (error(); as message) {
          <relay-callout kind="danger">{{ message }}</relay-callout>
        }
      </section>
    }
  `,
})
export class NewImport {
  private readonly imports = inject(ImportsApi);
  private readonly uploads = inject(SettingsAdminApi);
  private readonly finance = inject(Finance);
  private readonly route = inject(ActivatedRoute);
  readonly created = output<string>();

  protected readonly groups = GROUPS;
  protected readonly selected = signal<ImportTypeInfo | null>(null);
  protected readonly mode = signal<'file' | 'paste'>('file');
  protected readonly file = signal<File | null>(null);
  protected readonly pasted = signal('');
  protected readonly separator = signal<',' | ';'>(',');
  protected readonly accountId = signal('');
  protected readonly dragging = signal(false);
  protected readonly downloading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly accounts = computed(() =>
    this.finance.allAccounts().filter((account) => account.capabilities.write && account.status !== 'disabled'),
  );
  protected readonly hasAccounts = computed(() => this.accounts().length > 0);
  protected readonly ready = computed(() => {
    const option = this.selected();
    if (!option) return false;
    if (option.type === 'QifImport' && !this.accountId()) return false;
    return this.mode() === 'paste' && this.isCsv(option) ? this.pasted().trim().length > 0 : this.file() !== null;
  });

  constructor() {
    if (!this.finance.accounts()) void this.finance.refresh();
    // Opened from an account (?account_id=, optional ?type=): preselect both once the accounts are known.
    const query = this.route.snapshot.queryParamMap;
    const presetAccount = query.get('account_id');
    if (presetAccount) {
      const applied = effect(() => {
        const account = this.accounts().find((item) => item.id === presetAccount);
        if (!account && !this.finance.accounts()) return;
        untracked(() => {
          if (account) {
            this.select(importTypeInfo(presetType(account.account_type, query.get('type'))));
            this.accountId.set(account.id);
          }
        });
        applied.destroy();
      });
    }
  }

  protected hasTemplate(option: ImportTypeInfo): boolean {
    return CSV_TEMPLATE_TYPES.has(option.type);
  }

  protected async downloadSample(option: ImportTypeInfo): Promise<void> {
    this.downloading.set(true);
    try {
      const file = await this.imports.csvTemplate(option.type, this.accountId() || undefined);
      downloadText(file.filename, file.csv, file.content_type);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.downloading.set(false);
    }
  }

  protected typesIn(group: ImportTypeInfo['group']): ImportTypeInfo[] {
    return IMPORT_TYPES.filter((item) => item.group === group);
  }

  protected tone(option: ImportTypeInfo): string {
    return toneVar(option.tone);
  }

  protected isCsv(option: ImportTypeInfo): boolean {
    return option.group !== 'backup' && option.type !== 'QifImport';
  }

  protected select(option: ImportTypeInfo): void {
    this.selected.set(option);
    this.error.set(null);
    if (option.type === 'QifImport' && !this.accountId()) this.accountId.set(this.accounts()[0]?.id ?? '');
    if (!this.isCsv(option)) this.mode.set('file');
  }

  protected size(bytes: number): string {
    return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) void this.useFile(file);
  }

  protected onPick(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) void this.useFile(file);
  }

  protected onPaste(value: string): void {
    this.pasted.set(value);
    if (value.trim()) this.separator.set(detectSeparator(value));
  }

  private async useFile(file: File): Promise<void> {
    this.error.set(null);
    if (file.size > 10 * 1024 * 1024) {
      this.error.set('El archivo supera los 10 MB.');
      return;
    }
    this.file.set(file);
    const option = this.selected();
    if (option && this.isCsv(option)) {
      const head = await file.slice(0, 4096).text();
      this.separator.set(detectSeparator(head));
    }
  }

  protected async start(option: ImportTypeInfo): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const file =
        this.mode() === 'paste' && this.isCsv(option)
          ? new File([this.pasted()], 'pegado.csv', { type: 'text/csv' })
          : this.file();
      if (!file) throw new Error('Elige un archivo');
      const token = await this.uploads.upload(file);
      const record = await this.imports.start(option.type, token, {
        col_sep: this.isCsv(option) ? this.separator() : undefined,
        account_id: this.accountId() || undefined,
      });
      this.created.emit(record.id);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
