import { Component, type OnDestroy, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api';
import { Finance } from '../../core/finance';
import { Icon } from '../../shared/icon';
import { SECTION_STYLES, formatDateTime } from '../settings/shared';
import { Callout, CardHead, toneVar } from '../settings/ui';
import {
  COLUMN_FIELDS,
  type ImportConfig,
  type ImportDetail,
  type ImportMapping,
  type ImportRow,
  ImportsApi,
  MAPPING_INFO,
  TOTAL_LABELS,
  type WizardStep,
  guessHeader,
  importTypeInfo,
  nextStep,
  rowFields,
  statusInfo,
  stepsFor,
} from './api';

const AMOUNT_STRATEGIES: Record<string, string> = {
  signed_amount: 'Una columna con signo',
  custom_column: 'Una columna indica ingreso o gasto',
};
const SIGNAGE: Record<string, string> = {
  inflows_positive: 'Los ingresos son positivos',
  inflows_negative: 'Los ingresos son negativos',
};

/**
 * One import: its status, and while it is still editable the classic wizard
 * (configure → review rows → map → confirm) as a numbered stepper. Running
 * imports are polled until they finish.
 */
@Component({
  selector: 'relay-import-detail',
  imports: [FormsModule, Icon, CardHead, Callout],
  styles: [
    SECTION_STYLES,
    `
      .top { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
      .back { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px 6px 6px; border: 0; border-radius: 8px; font-size: 13px;
        color: var(--text-secondary); background-color: transparent; cursor: pointer; }
      .back:hover { color: var(--text-primary); background-color: var(--color-surface-hover); }
      .ident { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 240px; }
      .ident-icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 13px; font-size: 21px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, var(--color-container)); }
      .ident h2 { font-size: 20px; font-weight: var(--font-weight-semibold); letter-spacing: -0.01em; }
      .ident small { font-size: 12.5px; color: var(--text-secondary); }
      .status-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12.5px;
        font-weight: var(--font-weight-medium); color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
      .status-chip relay-icon { font-size: 14px; }

      .stepper { display: grid; grid-template-columns: repeat(var(--steps), minmax(0, 1fr)); gap: 8px; padding: 6px; border-radius: 16px;
        background-color: var(--color-surface-inset); }
      .step { position: relative; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 0; border-radius: 12px; text-align: left;
        color: var(--text-secondary); background-color: transparent; cursor: pointer; transition: background-color 120ms ease; }
      .step:disabled { cursor: default; opacity: 0.55; }
      .step:hover:not(:disabled) { background-color: var(--color-container-hover); }
      .step[aria-current='step'] { color: var(--text-primary); background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
      .num { display: grid; place-items: center; flex-shrink: 0; width: 28px; height: 28px; border-radius: 999px; font-size: 13px;
        font-weight: var(--font-weight-semibold); color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, transparent); }
      .step[aria-current='step'] .num { color: var(--color-white); background-color: var(--tone); }
      .step.done .num { color: var(--color-white); background-color: var(--color-green-500); }
      .step-text { display: flex; flex-direction: column; min-width: 0; }
      .step-text strong { font-size: 13.5px; font-weight: var(--font-weight-semibold); }
      .step-text small { font-size: 11.5px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      @media (max-width: 760px) { .step-text small { display: none; } .stepper { gap: 2px; } .step { padding: 8px; } }

      .colmap { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
      .colmap .form-field { position: relative; }
      .req { margin-left: 4px; color: var(--color-red-500); }
      .mapped-dot { position: absolute; top: 10px; right: 10px; width: 8px; height: 8px; border-radius: 999px; background-color: var(--color-green-500); }
      .format-hint { font-size: 12px; color: var(--text-secondary); }
      .format-hint strong { color: var(--color-green-500); font-weight: var(--font-weight-medium); }

      .table-wrap { overflow: auto; max-height: 480px; margin: 0 -16px -16px; border-top: 1px solid var(--border-primary); }
      table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; }
      th { position: sticky; top: 0; z-index: 1; padding: 9px 12px; font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.05em;
        text-align: left; text-transform: uppercase; white-space: nowrap; color: var(--text-secondary); background-color: var(--color-surface-inset);
        border-bottom: 1px solid var(--border-primary); }
      th.mapped { color: var(--color-indigo-500); }
      th .th-tag { display: block; margin-top: 2px; font-size: 10px; letter-spacing: 0; text-transform: none; color: var(--color-indigo-500); }
      td { padding: 6px 12px; border-bottom: 1px solid var(--border-primary); white-space: nowrap; max-width: 280px; overflow: hidden; text-overflow: ellipsis; }
      td.n { width: 1%; color: var(--text-subdued); font-variant-numeric: tabular-nums; }
      tr.bad td { background-color: color-mix(in oklab, var(--color-red-500) 6%, transparent); }
      tr.bad td.n { color: var(--color-red-500); font-weight: var(--font-weight-semibold); }
      td input { width: 100%; min-width: 90px; padding: 4px 6px; border: 1px solid transparent; border-radius: 6px; font: inherit;
        color: var(--text-primary); background-color: transparent; }
      td input:hover { border-color: var(--border-secondary); }
      td input:focus { outline: none; border-color: var(--color-indigo-500); background-color: var(--color-container); }
      td input.err { border-color: color-mix(in oklab, var(--color-red-500) 50%, transparent); }
      .row-errors { white-space: normal; font-size: 12px; color: var(--color-red-500); min-width: 200px; }
      .num-cell { text-align: right; font-variant-numeric: tabular-nums; }

      .seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 10px; background-color: var(--color-surface-inset); }
      .seg button { padding: 5px 12px; border: 0; border-radius: 8px; font-size: 13px; color: var(--text-secondary); background-color: transparent; cursor: pointer; }
      .seg button[aria-pressed='true'] { color: var(--text-primary); font-weight: var(--font-weight-medium); background-color: var(--color-container);
        box-shadow: var(--shadow-border-xs); }

      .maps { display: flex; flex-direction: column; margin: 0 -16px -16px; }
      .map-row { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(200px, 300px) 22px; align-items: center; gap: 12px;
        padding: 10px 16px; border-top: 1px solid var(--border-primary); }
      .map-key { display: flex; flex-direction: column; min-width: 0; }
      .map-key strong { font-size: 14px; font-weight: var(--font-weight-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .map-key em { font-style: normal; color: var(--text-subdued); }
      .map-ok { color: var(--color-green-500); } .map-warn { color: var(--color-orange-500); }
      @media (max-width: 640px) { .map-row { grid-template-columns: minmax(0, 1fr) 22px; } .map-row select { grid-column: 1 / -1; } .map-row .tag-soft { display: none; } }

      .totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
      .total { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; border-radius: 12px;
        background-color: color-mix(in oklab, var(--tone) 8%, var(--color-container)); box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--tone) 18%, transparent); }
      .total span { font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-secondary); }
      .total strong { font-size: 26px; font-weight: var(--font-weight-semibold); letter-spacing: -0.02em; color: var(--tone); font-variant-numeric: tabular-nums; }

      .state { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 32px 16px; text-align: center; }
      .state-icon { display: grid; place-items: center; width: 64px; height: 64px; border-radius: 20px; font-size: 30px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 14%, var(--color-container)); }
      .state h3 { font-size: 19px; font-weight: var(--font-weight-semibold); }
      .state p { max-width: 52ch; font-size: 13.5px; color: var(--text-secondary); }
      .bar { width: min(360px, 100%); height: 6px; overflow: hidden; border-radius: 999px; background-color: var(--color-surface-inset); }
      .bar span { display: block; width: 40%; height: 100%; border-radius: inherit; background-color: var(--tone); animation: slide 1.2s ease-in-out infinite; }
      @keyframes slide { from { transform: translateX(-100%); } to { transform: translateX(250%); } }

      .chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .pick { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border: 1px solid var(--border-secondary); border-radius: 999px;
        font-size: 13px; color: var(--text-secondary); background-color: var(--color-container); cursor: pointer; }
      .pick[aria-pressed='true'] { border-color: var(--tone); color: var(--text-primary); background-color: color-mix(in oklab, var(--tone) 10%, var(--color-container)); }
      .footer { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
      .spacer { flex: 1; }
    `,
  ],
  template: `
    <div class="top" [style.--tone]="typeTone()">
      <button type="button" class="back" (click)="back.emit()"><relay-icon name="arrow-left" />Importaciones</button>
    </div>

    @if (detail(); as d) {
      <div class="top" [style.--tone]="typeTone()">
        <div class="ident">
          <span class="ident-icon" aria-hidden="true"><relay-icon [name]="typeInfo().icon" /></span>
          <div>
            <h2>Importación de {{ typeInfo().label.toLowerCase() }}</h2>
            <small>{{ dateTime(d.created_at) }} · {{ d.rows_count ?? 0 }} filas{{ accountName(d.account_id) ? ' · ' + accountName(d.account_id) : '' }}</small>
          </div>
        </div>
        <span class="status-chip" [style.--tone]="statusTone()">
          <relay-icon [name]="status().icon" [class.spin]="running()" />{{ status().label }}
        </span>
        @if (d.status === 'pending' || d.status === 'failed') {
          <button type="button" class="button button--outline-danger button--small" [disabled]="busy()" (click)="remove()">
            <relay-icon name="trash-2" />{{ confirmDelete() ? '¿Eliminar?' : 'Eliminar' }}
          </button>
        }
      </div>

      @if (error(); as message) {
        <relay-callout kind="danger">{{ message }}</relay-callout>
      }

      @switch (d.status) {
        @case ('importing') {
          <section class="card" style="--tone: var(--color-blue-500)">
            <div class="state">
              <span class="state-icon"><relay-icon name="loader-circle" class="spin" /></span>
              <h3>Importando {{ d.rows_count ?? '' }} filas…</h3>
              <p>Puedes salir de esta pantalla; la importación sigue en segundo plano y los saldos se recalculan al terminar.</p>
              <div class="bar"><span></span></div>
            </div>
          </section>
        }
        @case ('reverting') {
          <section class="card" style="--tone: var(--color-orange-500)">
            <div class="state">
              <span class="state-icon"><relay-icon name="undo-2" /></span>
              <h3>Deshaciendo la importación…</h3>
              <p>Se están borrando los movimientos y cuentas que creó.</p>
              <div class="bar"><span></span></div>
            </div>
          </section>
        }
        @case ('complete') {
          <section class="card card--hero" style="--tone: var(--color-green-500)">
            <div class="state">
              <span class="state-icon"><relay-icon name="circle-check" /></span>
              <h3>Importación completada</h3>
              <p>Los datos ya están en Relay. Si algo no cuadra puedes deshacerla: se borrará todo lo que creó.</p>
            </div>
            @if (summaryTotals().length) {
              <div class="totals">
                @for (total of summaryTotals(); track total.key) {
                  <div class="total" [style.--tone]="total.tone"><span>{{ total.label }}</span><strong>{{ total.value }}</strong></div>
                }
              </div>
            }
          </section>
          @if (d.progress.revertable) {
            <section class="card card--danger">
              <relay-card-head icon="undo-2" tone="red" title="Deshacer importación"
                [subtitle]="revertInfo() ? 'Se borrarán ' + revertInfo()!.entries + ' movimientos y ' + revertInfo()!.accounts + ' cuentas creadas.' : 'Borra los movimientos y cuentas que creó esta importación.'">
                <button type="button" class="button button--outline-danger" [disabled]="busy()" (click)="revert()">
                  <relay-icon name="undo-2" />{{ revertInfo() ? 'Confirmar y deshacer' : 'Deshacer' }}
                </button>
              </relay-card-head>
            </section>
          }
        }
        @case ('revert_failed') {
          <relay-callout kind="danger">No se pudo deshacer: {{ d.error || 'error desconocido' }}</relay-callout>
          <section class="card card--danger">
            <relay-card-head icon="undo-2" tone="red" title="Reintentar deshacer">
              <button type="button" class="button button--outline-danger" [disabled]="busy()" (click)="revert()">
                {{ revertInfo() ? 'Confirmar' : 'Reintentar' }}
              </button>
            </relay-card-head>
          </section>
        }
      }

      @if (d.legacy && d.progress.editable) {
        <relay-callout kind="warning">
          Este servidor de Relay es anterior a la configuración de columnas desde aquí: actualízalo para configurarlas. Mientras tanto puedes revisar y confirmar.
        </relay-callout>
      }

      @if (d.status === 'failed' && d.error) {
        <relay-callout kind="danger"><strong>La importación falló.</strong> {{ d.error }} Revisa los pasos y vuelve a confirmar.</relay-callout>
      }

      @if (d.progress.editable && (d.status === 'pending' || d.status === 'failed')) {
        @if (d.import_session_id) {
          <relay-callout kind="info">Esta importación forma parte de una sesión por partes; se publica desde la API de sesiones.</relay-callout>
        } @else {
          <nav class="stepper" aria-label="Pasos de la importación" [style.--steps]="steps().length">
            @for (step of steps(); track step.id; let i = $index) {
              <button type="button" class="step" [class.done]="isDone(step.id)" [style.--tone]="tone(step.tone)"
                [attr.aria-current]="current() === step.id ? 'step' : null" [disabled]="!reachable(step.id)" (click)="current.set(step.id)">
                <span class="num">@if (isDone(step.id) && current() !== step.id) {<relay-icon name="check" />} @else {{{ i + 1 }}}</span>
                <span class="step-text"><strong>{{ step.label }}</strong><small>{{ step.hint }}</small></span>
              </button>
            }
          </nav>

          @switch (current()) {
            @case ('configure') {
              @if (d.suggested_template_id) {
                <relay-callout kind="success" icon="sparkles">
                  Ya importaste un archivo parecido en esta cuenta.
                  <button type="button" class="link-button" [disabled]="busy()" (click)="applyTemplate(d.suggested_template_id!)">Usar la misma configuración</button>
                </relay-callout>
              }
              @if (d.csv?.error) {
                <relay-callout kind="danger">No se pudo leer el CSV: {{ d.csv?.error }}. Prueba con otro separador.</relay-callout>
              }

              <section class="card">
                <relay-card-head icon="layers" tone="indigo" title="Columnas" [count]="mappedCount() + ' / ' + configurable().length"
                  subtitle="Indica qué columna del archivo corresponde a cada dato. Las marcadas con * son obligatorias." [divided]="true" />
                @if (configurable().length) {
                  <div class="colmap">
                    @for (key of configurable(); track key) {
                      <label class="form-field">
                        <span class="form-field__label">{{ label(key) }}@if (isRequired(key)) {<span class="req">*</span>}</span>
                        <select class="form-field__input" [ngModel]="draft()[attrOf(key)] ?? ''" (ngModelChange)="setDraft(attrOf(key), $event)">
                          <option value="">{{ isRequired(key) ? 'Elige una columna' : 'No importar' }}</option>
                          @for (header of d.csv?.headers ?? []; track header) {
                            <option [value]="header">{{ header }}</option>
                          }
                        </select>
                        @if (draft()[attrOf(key)]) {
                          <span class="mapped-dot" aria-hidden="true"></span>
                        }
                      </label>
                    }
                  </div>
                } @else {
                  <relay-callout kind="info">Este tipo usa los nombres de columna del archivo tal cual ({{ requiredLabels() }}). Comprueba la muestra y continúa.</relay-callout>
                }
              </section>

              <section class="card">
                <relay-card-head icon="settings" tone="violet" title="Formato" subtitle="Cómo leer fechas, números e importes." [divided]="true" />
                <div class="fields">
                  @if (d.column_keys.includes('date') || d.type === 'QifImport') {
                    <label class="form-field">
                      <span class="form-field__label">Formato de fecha</span>
                      <select class="form-field__input" [ngModel]="draft()['date_format'] ?? ''" (ngModelChange)="setDraft('date_format', $event)">
                        @for (format of d.options.date_formats; track format.value) {
                          <option [value]="format.value">{{ format.label }}{{ suggested(format.value) ? ' · ' + suggested(format.value) : '' }}</option>
                        }
                      </select>
                    </label>
                  }
                  @if (d.column_keys.includes('amount') || d.column_keys.includes('price')) {
                    <label class="form-field">
                      <span class="form-field__label">Formato de número</span>
                      <select class="form-field__input" [ngModel]="draft()['number_format'] ?? ''" (ngModelChange)="setDraft('number_format', $event)">
                        @for (format of d.options.number_formats; track format) {
                          <option [value]="format">{{ format }}</option>
                        }
                      </select>
                    </label>
                  }
                  @if (d.type === 'TransactionImport' || d.type === 'TradeImport') {
                    <label class="form-field">
                      <span class="form-field__label">Signo del importe</span>
                      <select class="form-field__input" [ngModel]="draft()['amount_type_strategy'] ?? 'signed_amount'" (ngModelChange)="setDraft('amount_type_strategy', $event)">
                        @for (strategy of d.options.amount_type_strategies; track strategy) {
                          <option [value]="strategy">{{ strategyLabel(strategy) }}</option>
                        }
                      </select>
                    </label>
                    @if ((draft()['amount_type_strategy'] ?? 'signed_amount') === 'signed_amount') {
                      <label class="form-field">
                        <span class="form-field__label">Convención</span>
                        <select class="form-field__input" [ngModel]="draft()['signage_convention'] ?? 'inflows_positive'" (ngModelChange)="setDraft('signage_convention', $event)">
                          @for (signage of d.options.signage_conventions; track signage) {
                            <option [value]="signage">{{ signageLabel(signage) }}</option>
                          }
                        </select>
                      </label>
                    } @else {
                      <label class="form-field">
                        <span class="form-field__label">Columna del tipo</span>
                        <select class="form-field__input" [ngModel]="draft()['entity_type_col_label'] ?? ''" (ngModelChange)="setDraft('entity_type_col_label', $event)">
                          <option value="">Elige una columna</option>
                          @for (header of d.csv?.headers ?? []; track header) {
                            <option [value]="header">{{ header }}</option>
                          }
                        </select>
                      </label>
                      <label class="form-field">
                        <span class="form-field__label">Valor que indica ingreso</span>
                        <input class="form-field__input" placeholder="p. ej. Abono" [ngModel]="draft()['amount_type_inflow_value'] ?? ''"
                          (ngModelChange)="setDraft('amount_type_inflow_value', $event)" />
                      </label>
                    }
                  }
                  <label class="form-field">
                    <span class="form-field__label">Separador</span>
                    <select class="form-field__input" [ngModel]="draft()['col_sep'] ?? ','" (ngModelChange)="setDraft('col_sep', $event)">
                      <option value=",">Coma ( , )</option>
                      <option value=";">Punto y coma ( ; )</option>
                    </select>
                  </label>
                  <label class="form-field">
                    <span class="form-field__label">Saltar filas iniciales</span>
                    <input class="form-field__input" type="number" min="0" step="1" [ngModel]="draft()['rows_to_skip'] ?? 0"
                      (ngModelChange)="setDraft('rows_to_skip', $event)" />
                  </label>
                  @if (d.column_keys.includes('account') || d.type === 'TransactionImport' || d.type === 'TradeImport') {
                    <label class="form-field">
                      <span class="form-field__label">Cuenta de destino</span>
                      <select class="form-field__input" [ngModel]="draft()['account_id'] ?? ''" (ngModelChange)="setDraft('account_id', $event)">
                        <option value="">Indicada en la columna Cuenta</option>
                        @for (account of accounts(); track account.id) {
                          <option [value]="account.id">{{ account.name }}</option>
                        }
                      </select>
                    </label>
                  }
                </div>
                @if (dateHint(); as hint) {
                  <p class="format-hint">La primera fecha del archivo se leerá como <strong>{{ hint }}</strong>.</p>
                }
              </section>

              @if (d.qif; as qif) {
                <section class="card">
                  <relay-card-head icon="shapes" tone="violet" title="Categorías y etiquetas del QIF"
                    subtitle="Elige cuáles importar; las demás quedarán sin categoría o sin etiqueta." [divided]="true" />
                  <div class="chips" style="--tone: var(--color-violet-500)">
                    @for (category of qif.categories; track category) {
                      <button type="button" class="pick" [attr.aria-pressed]="qifCategories().has(category)" (click)="toggleQif('category', category)">
                        <relay-icon [name]="qifCategories().has(category) ? 'check' : 'shapes'" />{{ category }}
                      </button>
                    } @empty {
                      <span class="empty">El archivo no tiene categorías.</span>
                    }
                  </div>
                  <div class="chips" style="--tone: var(--color-red-500)">
                    @for (tag of qif.tags; track tag) {
                      <button type="button" class="pick" [attr.aria-pressed]="qifTags().has(tag)" (click)="toggleQif('tag', tag)">
                        <relay-icon [name]="qifTags().has(tag) ? 'check' : 'tag'" />{{ tag }}
                      </button>
                    }
                  </div>
                </section>
              }

              @if (d.csv?.headers?.length) {
                <section class="card">
                  <relay-card-head icon="eye" tone="gray" title="Muestra del archivo" [subtitle]="'Primeras ' + d.csv!.sample.length + ' filas; las columnas asignadas se resaltan.'" [divided]="true" />
                  <div class="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          @for (header of d.csv!.headers; track header) {
                            <th [class.mapped]="usedBy(header)">{{ header }}@if (usedBy(header); as used) {<span class="th-tag">→ {{ used }}</span>}</th>
                          }
                        </tr>
                      </thead>
                      <tbody>
                        @for (row of d.csv!.sample; track $index) {
                          <tr>
                            @for (header of d.csv!.headers; track header) {
                              <td>{{ row[header] }}</td>
                            }
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                </section>
              }

              <div class="footer">
                <span class="muted small">Al guardar se vuelven a leer las filas del archivo.</span>
                <button type="button" class="button button--primary" [disabled]="busy() || missingRequired().length > 0" (click)="saveConfig()">
                  <relay-icon [name]="busy() ? 'loader-circle' : 'arrow-right'" [class.spin]="busy()" />Guardar y revisar filas
                </button>
              </div>
              @if (missingRequired().length) {
                <relay-callout kind="warning">Falta asignar: {{ missingRequired().join(', ') }}.</relay-callout>
              }
            }

            @case ('clean') {
              <div class="kv">
                <div class="tone-indigo"><span class="k">Filas</span><span class="v">{{ d.rows_count ?? 0 }}</span></div>
                <div [class.tone-red]="d.invalid_rows_count > 0"><span class="k">Con errores</span>
                  <span class="v" [style.color]="d.invalid_rows_count ? 'var(--color-red-500)' : 'var(--color-green-500)'">{{ d.invalid_rows_count }}</span></div>
                <div><span class="k">Correctas</span><span class="v">{{ (d.rows_count ?? 0) - d.invalid_rows_count }}</span></div>
              </div>
              @if (d.legacy) {
                <relay-callout kind="info">Revisa las filas: las que tienen errores aparecen en rojo.</relay-callout>
              } @else if (d.invalid_rows_count > 0) {
                <relay-callout kind="warning">Corrige las celdas marcadas en rojo; los cambios se guardan al salir de cada celda.</relay-callout>
              } @else {
                <relay-callout kind="success">Todas las filas son válidas.</relay-callout>
              }
              <section class="card">
                <relay-card-head icon="list-checks" tone="orange" title="Filas" [count]="onlyInvalid() ? d.invalid_rows_count : d.rows_count" [divided]="true">
                  <div class="seg" role="group" aria-label="Filtrar filas">
                    <button type="button" [attr.aria-pressed]="!onlyInvalid()" (click)="onlyInvalid.set(false)">Todas</button>
                    <button type="button" [attr.aria-pressed]="onlyInvalid()" (click)="onlyInvalid.set(true)">Solo con errores</button>
                  </div>
                </relay-card-head>
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>#</th>
                        @for (field of fields(); track field) {
                          <th>{{ label(field) }}</th>
                        }
                        <th>Errores</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (row of rows(); track row.id) {
                        <tr [class.bad]="row.errors.length">
                          <td class="n">{{ row.source_row_number ?? '' }}</td>
                          @for (field of fields(); track field) {
                            <td [class.num-cell]="field === 'amount' || field === 'price' || field === 'qty'">
                              <input [value]="row[field] ?? ''" [class.err]="row.errors.length" [attr.aria-label]="label(field) + ' fila ' + row.source_row_number"
                                [disabled]="!d.progress.editable" (change)="saveCell(row, field, $any($event.target).value)" />
                            </td>
                          }
                          <td class="row-errors">{{ row.errors.join(' · ') }}</td>
                        </tr>
                      } @empty {
                        <tr><td [attr.colspan]="fields().length + 2" class="empty">{{ rowsLoaded() ? 'No hay filas en este filtro.' : 'Cargando…' }}</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
              </section>
              @if (hasMoreRows()) {
                <button type="button" class="button button--outline align-start" [disabled]="busy()" (click)="loadRows(false)">Cargar más filas</button>
              }
              <div class="footer">
                <button type="button" class="button button--secondary" (click)="current.set('configure')"><relay-icon name="arrow-left" />Configurar</button>
                <button type="button" class="button button--primary" [disabled]="busy() || d.invalid_rows_count > 0" (click)="goNext('clean')">
                  Continuar<relay-icon name="arrow-right" />
                </button>
              </div>
            }

            @case ('map') {
              @for (group of mappingGroups(); track group.type) {
                <section class="card">
                  <relay-card-head [icon]="mapInfo(group.type).icon" [tone]="mapInfo(group.type).tone" [title]="mapInfo(group.type).label"
                    [count]="group.items.length" [subtitle]="mapInfo(group.type).hint" [divided]="true" />
                  <div class="maps">
                    @for (mapping of group.items; track mapping.id) {
                      <div class="map-row">
                        <span class="map-key"><strong>{{ mapping.key || '(vacío)' }}</strong>
                          @if (mapping.key === '') {<em>Filas sin valor en esta columna</em>}</span>
                        <span class="tag-soft">{{ mapping.values_count ?? 0 }} filas</span>
                        <select class="form-field__input select" [attr.aria-label]="'Asignar ' + mapping.key" [disabled]="busy()"
                          [ngModel]="choiceOf(mapping)" (ngModelChange)="setMapping(mapping, $event)">
                          <option value="">{{ mapInfo(group.type).empty }}</option>
                          @for (option of mapping.selectable_values; track option.value) {
                            <option [value]="option.value">{{ option.value === mapping.create_new_key ? '＋ Crear «' + mapping.key + '»' : option.label }}</option>
                          }
                        </select>
                        <relay-icon [name]="mappingOk(mapping) ? 'circle-check' : 'circle-alert'" [class.map-ok]="mappingOk(mapping)" [class.map-warn]="!mappingOk(mapping)" />
                      </div>
                    }
                  </div>
                </section>
              } @empty {
                <relay-callout kind="info">No hay nada que asignar en esta importación.</relay-callout>
              }
              <div class="footer">
                <button type="button" class="button button--secondary" (click)="current.set('clean')"><relay-icon name="arrow-left" />Revisar</button>
                <button type="button" class="button button--primary" [disabled]="busy() || !allMapped()" (click)="goNext('map')">Continuar<relay-icon name="arrow-right" /></button>
              </div>
            }

            @case ('confirm') {
              @if (preview(); as p) {
                <section class="card card--hero" [style.--tone]="p.valid ? 'var(--color-green-500)' : 'var(--color-orange-500)'">
                  <relay-card-head [icon]="p.valid ? 'circle-check' : 'triangle-alert'" [tone]="p.valid ? 'green' : 'orange'"
                    [title]="p.valid ? 'Todo listo para importar' : 'Aún hay pasos pendientes'"
                    [subtitle]="p.valid ? 'Esto es lo que se va a crear en Relay.' : 'Revisa las filas con errores y las asignaciones.'" />
                  @if (totals().length) {
                    <div class="totals">
                      @for (total of totals(); track total.key) {
                        <div class="total" [style.--tone]="total.tone"><span>{{ total.label }}</span><strong>{{ total.value }}</strong></div>
                      }
                    </div>
                  }
                  @if (isBackup()) {
                    <relay-callout [kind]="backupReady() ? 'info' : 'warning'">
                      {{ backupReady() ? 'Copia completa: se restaurará en este hogar vacío.' : 'Una copia completa solo se puede restaurar en un hogar vacío.' }}
                    </relay-callout>
                  }
                </section>
                <div class="footer">
                  @if (steps().length > 1) {
                    <button type="button" class="button button--secondary" (click)="current.set(steps()[steps().length - 2].id)"><relay-icon name="arrow-left" />Volver</button>
                  }
                  <span class="spacer"></span>
                  <button type="button" class="button button--primary" [disabled]="busy() || !p.valid || (isBackup() && !backupReady())" (click)="publish()">
                    <relay-icon [name]="busy() ? 'loader-circle' : 'upload'" [class.spin]="busy()" />{{ isBackup() ? 'Restaurar copia' : 'Importar ' + (d.rows_count ?? '') + ' filas' }}
                  </button>
                </div>
              } @else {
                <p class="skeleton skeleton-row">&nbsp;</p>
              }
            }
          }
        }
      }
    } @else {
      <section class="card"><p class="skeleton skeleton-row">&nbsp;</p><p class="skeleton skeleton-row">&nbsp;</p></section>
    }
  `,
})
export class ImportDetailView implements OnDestroy {
  private readonly api = inject(ImportsApi);
  private readonly finance = inject(Finance);
  readonly importId = input.required<string>();
  readonly back = output<void>();
  readonly deleted = output<void>();

  protected readonly detail = signal<ImportDetail | null>(null);
  protected readonly current = signal<WizardStep>('configure');
  protected readonly draft = signal<Record<string, string | number | null>>({});
  protected readonly rows = signal<ImportRow[]>([]);
  protected readonly rowsLoaded = signal(false);
  protected readonly hasMoreRows = signal(false);
  protected readonly onlyInvalid = signal(false);
  protected readonly mappings = signal<ImportMapping[]>([]);
  protected readonly preview = signal<{ valid: boolean; totals?: Record<string, number>; preview_token: string; destination_empty?: boolean } | null>(null);
  protected readonly revertInfo = signal<{ entries: number; accounts: number; preview_token: string } | null>(null);
  protected readonly qifCategories = signal(new Set<string>());
  protected readonly qifTags = signal(new Set<string>());
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly confirmDelete = signal(false);
  protected readonly dateTime = formatDateTime;
  private rowsPage = 0;
  private poll: ReturnType<typeof setTimeout> | undefined;

  protected readonly typeInfo = computed(() => importTypeInfo(this.detail()?.type ?? ''));
  protected readonly typeTone = computed(() => toneVar(this.typeInfo().tone));
  protected readonly status = computed(() => statusInfo(this.detail()?.status ?? 'pending'));
  protected readonly statusTone = computed(() => toneVar(this.status().tone));
  protected readonly running = computed(() => ['importing', 'reverting'].includes(this.detail()?.status ?? ''));
  protected readonly steps = computed(() => (this.detail() ? stepsFor(this.detail()!) : []));
  protected readonly accounts = computed(() => this.finance.allAccounts().filter((account) => account.capabilities.write));
  protected readonly isBackup = computed(() => ['RelayImport', 'SureImport'].includes(this.detail()?.type ?? ''));
  protected readonly backupReady = computed(() => this.preview()?.destination_empty === true);
  /** Column keys that have a configurable column attribute. */
  protected readonly configurable = computed(() => (this.detail()?.column_keys ?? []).filter((key) => COLUMN_FIELDS[key]?.attr));
  protected readonly mappedCount = computed(() => this.configurable().filter((key) => this.draft()[this.attrOf(key)]).length);
  protected readonly missingRequired = computed(() =>
    (this.detail()?.required_column_keys ?? [])
      .filter((key) => COLUMN_FIELDS[key]?.attr && !this.draft()[this.attrOf(key)])
      .map((key) => this.label(key)),
  );
  protected readonly fields = computed(() => rowFields(this.detail()?.column_keys ?? []));
  protected readonly mappingGroups = computed(() => {
    const groups = new Map<string, ImportMapping[]>();
    for (const mapping of this.mappings()) groups.set(mapping.type, [...(groups.get(mapping.type) ?? []), mapping]);
    return [...groups.entries()].map(([type, items]) => ({ type, items }));
  });
  protected readonly allMapped = computed(() => this.mappings().every((mapping) => this.mappingOk(mapping)));
  protected readonly totals = computed(() => this.toTotals(this.preview()?.totals ?? {}));
  protected readonly summaryTotals = computed(() => this.toTotals((this.detail()?.summary as Record<string, unknown>) ?? {}));
  protected readonly dateHint = computed(() => {
    const format = this.draft()['date_format'];
    return this.detail()?.date_format_suggestions.find((item) => item.format === format)?.preview ?? null;
  });

  constructor() {
    effect(() => {
      const id = this.importId();
      untracked(() => void this.load(id, true));
    });
    effect(() => {
      const step = this.current();
      const filter = this.onlyInvalid();
      untracked(() => void this.enterStep(step, filter));
    });
  }

  ngOnDestroy(): void {
    clearTimeout(this.poll);
  }

  protected tone = toneVar;

  protected label(key: string): string {
    return COLUMN_FIELDS[key]?.label ?? key;
  }

  protected attrOf(key: string): string {
    return COLUMN_FIELDS[key]?.attr ?? key;
  }

  protected isRequired(key: string): boolean {
    return this.detail()?.required_column_keys.includes(key) ?? false;
  }

  protected requiredLabels(): string {
    return (this.detail()?.required_column_keys ?? []).join(', ');
  }

  protected strategyLabel(value: string): string {
    return AMOUNT_STRATEGIES[value] ?? value;
  }

  protected signageLabel(value: string): string {
    return SIGNAGE[value] ?? value;
  }

  protected mapInfo(type: string): (typeof MAPPING_INFO)[string] {
    return MAPPING_INFO[type] ?? { label: type, hint: '', icon: 'layers', tone: 'gray', empty: 'Sin asignar' };
  }

  protected suggested(format: string): string {
    return this.detail()?.date_format_suggestions.find((item) => item.format === format)?.preview ?? '';
  }

  /** Which field a CSV header is assigned to, for the sample table. */
  protected usedBy(header: string): string | null {
    const key = this.configurable().find((item) => this.draft()[this.attrOf(item)] === header);
    return key ? this.label(key) : null;
  }

  protected accountName(id: string | null): string {
    return id ? (this.finance.allAccounts().find((account) => account.id === id)?.name ?? '') : '';
  }

  protected setDraft(attr: string, value: string | number | null): void {
    this.draft.update((draft) => ({ ...draft, [attr]: value }));
  }

  protected isDone(step: WizardStep): boolean {
    const d = this.detail();
    if (!d) return false;
    switch (step) {
      case 'configure':
        return d.progress.configured;
      case 'clean':
        return d.progress.cleaned;
      case 'map':
        return d.progress.publishable;
      default:
        return false;
    }
  }

  protected reachable(step: WizardStep): boolean {
    const order = this.steps().map((item) => item.id);
    const index = order.indexOf(step);
    return index === 0 || order.slice(0, index).every((previous) => this.isDone(previous));
  }

  protected choiceOf(mapping: ImportMapping): string {
    if (mapping.type === 'Import::AccountTypeMapping') return mapping.value ?? '';
    if (mapping.mappable_id) return mapping.mappable_id;
    return mapping.create_when_empty ? mapping.create_new_key : '';
  }

  protected mappingOk(mapping: ImportMapping): boolean {
    if (mapping.type === 'Import::AccountTypeMapping') return !!mapping.value;
    if (mapping.type === 'Import::AccountMapping') return !!mapping.mappable_id || mapping.create_when_empty || !this.needsAccount(mapping);
    return true;
  }

  private needsAccount(mapping: ImportMapping): boolean {
    return mapping.key !== '' || !this.detail()?.account_id;
  }

  protected toggleQif(kind: 'category' | 'tag', value: string): void {
    const target = kind === 'category' ? this.qifCategories : this.qifTags;
    target.update((set) => {
      const next = new Set(set);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  }

  protected async saveConfig(): Promise<void> {
    const d = this.detail();
    if (!d) return;
    await this.run(async () => {
      const draft = { ...this.draft() };
      if (draft['rows_to_skip'] !== null && draft['rows_to_skip'] !== undefined) draft['rows_to_skip'] = Number(draft['rows_to_skip']) || 0;
      if (d.csv) await this.api.configure(d.id, draft as Partial<ImportConfig>);
      if (d.qif) await this.api.selectQif(d.id, [...this.qifCategories()], [...this.qifTags()]);
      await this.load(d.id, false);
      this.onlyInvalid.set((this.detail()?.invalid_rows_count ?? 0) > 0);
      this.current.set('clean');
    });
  }

  protected async applyTemplate(templateId: string): Promise<void> {
    const d = this.detail();
    if (!d) return;
    await this.run(async () => {
      await this.api.applyTemplate(d.id, templateId);
      await this.load(d.id, false);
      this.draft.set(this.initialDraft(this.detail()!));
    });
  }

  protected async saveCell(row: ImportRow, field: string, value: string): Promise<void> {
    const d = this.detail();
    if (!d || (row[field] ?? '') === value) return;
    try {
      const updated = await this.api.updateRow(d.id, row.id, { [field]: value });
      this.rows.update((rows) => rows.map((item) => (item.id === row.id ? updated : item)));
      const fresh = await this.api.get(d.id);
      this.detail.set(fresh);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected async setMapping(mapping: ImportMapping, choice: string): Promise<void> {
    const d = this.detail();
    if (!d) return;
    await this.run(async () => {
      const updated = await this.api.updateMapping(d.id, mapping, choice);
      this.mappings.update((items) => items.map((item) => (item.id === mapping.id ? { ...item, ...updated } : item)));
      this.detail.set(await this.api.get(d.id));
    });
  }

  protected goNext(from: WizardStep): void {
    const order = this.steps().map((step) => step.id);
    const next = order[order.indexOf(from) + 1];
    if (next) this.current.set(next);
  }

  protected async publish(): Promise<void> {
    const d = this.detail();
    const p = this.preview();
    if (!d || !p) return;
    await this.run(async () => {
      if (this.isBackup()) await this.api.restoreBackup(d.id, p.preview_token);
      else await this.api.publish(d.id, p.preview_token);
      await this.load(d.id, false);
    });
  }

  protected async revert(): Promise<void> {
    const d = this.detail();
    if (!d) return;
    await this.run(async () => {
      const info = this.revertInfo();
      if (!info) {
        this.revertInfo.set(await this.api.previewRevert(d.id));
        return;
      }
      await this.api.revert(d.id, info.preview_token);
      this.revertInfo.set(null);
      await this.load(d.id, false);
    });
  }

  protected async remove(): Promise<void> {
    const d = this.detail();
    if (!d) return;
    if (!this.confirmDelete()) {
      this.confirmDelete.set(true);
      return;
    }
    await this.run(async () => {
      await this.api.cancel(d.id);
      this.deleted.emit();
    });
  }

  private toTotals(source: Record<string, unknown>): { key: string; label: string; value: string; tone: string }[] {
    const tones = ['var(--color-indigo-500)', 'var(--color-violet-500)', 'var(--color-blue-500)', 'var(--color-orange-500)', 'var(--color-green-500)'];
    return Object.entries(source)
      .filter(([, value]) => typeof value === 'number')
      .map(([key, value], index) => ({
        key,
        label: TOTAL_LABELS[key] ?? key.replace(/_/g, ' '),
        value: (value as number).toLocaleString('es-ES'),
        tone: tones[index % tones.length],
      }));
  }

  private initialDraft(d: ImportDetail): Record<string, string | number | null> {
    const draft: Record<string, string | number | null> = { ...(d.config as unknown as Record<string, string | number | null>) };
    // Fill in obvious columns the first time, from common Spanish and English headers.
    if (!d.progress.configured || !this.configurable().some((key) => draft[this.attrOf(key)])) {
      for (const key of d.column_keys) {
        const attr = COLUMN_FIELDS[key]?.attr;
        if (attr && !draft[attr]) draft[attr] = guessHeader(key, d.csv?.headers ?? []);
      }
    }
    draft['date_format'] ??= d.date_format_suggestions[0]?.format ?? d.options.date_formats[0]?.value ?? null;
    draft['number_format'] ??= d.options.number_formats[0] ?? null;
    draft['amount_type_strategy'] ??= 'signed_amount';
    draft['signage_convention'] ??= 'inflows_positive';
    draft['col_sep'] ??= ',';
    return draft;
  }

  private async enterStep(step: WizardStep, onlyInvalid: boolean): Promise<void> {
    const d = this.detail();
    if (!d || !d.progress.editable) return;
    this.error.set(null);
    try {
      if (step === 'clean') await this.loadRows(true, onlyInvalid);
      if (step === 'map') this.mappings.set(await this.api.mappings(d.id));
      if (step === 'confirm') {
        this.preview.set(null);
        this.preview.set(this.isBackup() ? await this.api.validateBackup(d.id).catch(() => this.api.preview(d.id)) : await this.api.preview(d.id));
      }
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  async loadRows(reset: boolean, onlyInvalid = this.onlyInvalid()): Promise<void> {
    const d = this.detail();
    if (!d) return;
    if (reset) {
      this.rowsPage = 0;
      this.rows.set([]);
      this.rowsLoaded.set(false);
    }
    const page = await this.api.rows(d.id, this.rowsPage + 1, onlyInvalid);
    this.rowsPage++;
    this.rows.update((rows) => (reset ? page.data : [...rows, ...page.data]));
    this.hasMoreRows.set(!!page.pagination.next_page);
    this.rowsLoaded.set(true);
  }

  private async load(id: string, first: boolean): Promise<void> {
    clearTimeout(this.poll);
    try {
      const d = await this.api.get(id);
      if (id !== this.importId()) return;
      this.detail.set(d);
      if (first) {
        this.draft.set(this.initialDraft(d));
        this.qifCategories.set(new Set(d.qif?.selected_categories ?? d.qif?.categories ?? []));
        this.qifTags.set(new Set(d.qif?.selected_tags ?? d.qif?.tags ?? []));
        if (!this.finance.accounts()) void this.finance.refresh();
      }
      if (first || !d.progress.editable) this.current.set(nextStep(d));
      if (d.status === 'importing' || d.status === 'reverting') {
        this.poll = setTimeout(() => void this.load(id, false), 2000);
      } else if (!first && d.status === 'complete') {
        void this.finance.refresh();
      }
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
