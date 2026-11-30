import { Component, type ElementRef, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api';
import { Icon } from '../../shared/icon';
import {
  ACTION_LABELS,
  FIELD_LABELS,
  OPERATOR_LABELS,
  type DraftAction,
  type DraftCondition,
  type Rule,
  type RuleDraft,
  type RuleOptions,
  RulesApi,
  VALUELESS,
  blankAction,
  blankCondition,
  blankGroup,
  draftFromRule,
  draftPayload,
  draftProblem,
} from './model';
import { RuleSentence } from './sentence';
import { RuleValueInput } from './value-input';

/**
 * Create or edit a rule in a centred modal, styled like the transaction
 * detail: name and scope on top, then "Si…" conditions (with and/or groups),
 * "Entonces…" actions and a live sentence preview. Conditions and actions are
 * saved as a whole, like classic Relay's form.
 */
@Component({
  selector: 'relay-rule-editor',
  imports: [NgTemplateOutlet, FormsModule, Icon, RuleSentence, RuleValueInput],
  styles: `
    .drawer-panel.rule-panel { width: 720px; }
    .rule-top { display: flex; flex-direction: column; gap: 12px; margin: 0 12px; padding: 16px; border-radius: 16px;
      background-color: color-mix(in oklab, var(--color-indigo-500) 6%, var(--color-container));
      background-image: radial-gradient(120% 140% at 100% 0%, color-mix(in oklab, var(--color-indigo-500) 14%, transparent), transparent 60%);
      box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--color-indigo-500) 18%, transparent); }
    .name { width: 100%; padding: 0; border: 0; outline: none; font: inherit; font-size: 20px; font-weight: var(--font-weight-semibold);
      letter-spacing: -0.01em; color: var(--text-primary); background: transparent; }
    .name::placeholder { color: var(--text-subdued); }
    .top-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; }
    .scope { display: inline-flex; align-items: center; gap: 4px; padding: 3px; border-radius: 10px; background-color: var(--color-container);
      box-shadow: var(--shadow-border-xs); }
    .scope button { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border: 0; border-radius: 7px; font-size: 13px;
      color: var(--text-secondary); background: transparent; cursor: pointer; }
    .scope button.active { color: var(--text-primary); font-weight: var(--font-weight-medium); background-color: var(--color-surface-inset); }
    .date { height: 32px; padding: 0 8px; border: 0; border-radius: 8px; font: inherit; font-size: 13px; color: var(--text-primary);
      background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
    .active-toggle { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; font-size: 13px; color: var(--text-secondary); cursor: pointer; }
    .kw { display: inline-flex; align-items: center; height: 22px; padding: 0 7px; border-radius: 6px; font-family: var(--font-mono); font-size: 11px;
      font-weight: var(--font-weight-semibold); letter-spacing: 0.06em; }
    .kw--if { color: var(--color-indigo-500); background-color: color-mix(in oklab, var(--color-indigo-500) 12%, transparent); }
    .kw--then { color: var(--color-green-600); background-color: color-mix(in oklab, var(--color-green-500) 13%, transparent); }
    .card-title { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--text-secondary); }
    .card-title strong { font-weight: var(--font-weight-medium); color: var(--text-primary); }
    .cond { display: grid; grid-template-columns: minmax(130px, 1fr) minmax(120px, 0.9fr) minmax(0, 1.6fr) 32px; align-items: center; gap: 8px; }
    .cond select, .op-select { width: 100%; height: 38px; padding: 0 28px 0 10px; border: 0; border-radius: 10px; font: inherit; font-size: 14px;
      color: var(--text-primary); background-color: var(--color-container); box-shadow: var(--shadow-border-xs); appearance: none; cursor: pointer;
      background-image: linear-gradient(45deg, transparent 50%, var(--text-secondary) 50%), linear-gradient(135deg, var(--text-secondary) 50%, transparent 50%);
      background-position: calc(100% - 14px) 17px, calc(100% - 10px) 17px; background-size: 4px 4px; background-repeat: no-repeat; }
    .cond .wide { grid-column: 3 / 4; }
    .cond--valueless { grid-template-columns: minmax(130px, 1fr) minmax(120px, 0.9fr) minmax(0, 1.6fr) 32px; }
    .joiner { display: flex; align-items: center; gap: 8px; font-size: 11px; font-weight: var(--font-weight-semibold); letter-spacing: 0.06em;
      text-transform: uppercase; color: var(--text-subdued); }
    .joiner::after { content: ''; flex: 1; height: 1px; background-color: var(--border-primary); }
    .group { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 12px;
      border: 1px dashed color-mix(in oklab, var(--color-indigo-500) 45%, transparent);
      background-color: color-mix(in oklab, var(--color-indigo-500) 4%, transparent); }
    .group-head { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text-secondary); }
    .group-op { display: inline-flex; padding: 2px; border-radius: 8px; background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
    .group-op button { padding: 3px 10px; border: 0; border-radius: 6px; font-size: 12px; font-weight: var(--font-weight-medium); color: var(--text-secondary);
      background: transparent; cursor: pointer; }
    .group-op button.active { color: var(--color-white); background-color: var(--color-indigo-500); }
    .sub-joiner { font-size: 11px; font-weight: var(--font-weight-semibold); text-transform: uppercase; color: var(--color-indigo-500); padding-left: 4px; }
    .act { display: grid; grid-template-columns: minmax(180px, 0.9fr) minmax(0, 1.4fr) 32px; align-items: start; gap: 8px; }
    .remove { display: grid; place-items: center; width: 32px; height: 38px; border: 0; border-radius: 8px; color: var(--text-subdued);
      background: transparent; cursor: pointer; }
    .remove:hover { color: var(--color-red-500); background-color: color-mix(in oklab, var(--color-red-500) 10%, transparent); }
    .add-row { display: flex; flex-wrap: wrap; gap: 8px; }
    .add { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border: 1px dashed var(--border-secondary); border-radius: 999px;
      font-size: 13px; font-weight: var(--font-weight-medium); color: var(--text-secondary); background: transparent; cursor: pointer; }
    .add:hover { color: var(--text-primary); border-color: var(--border-primary); }
    .hint { font-size: 12.5px; color: var(--text-secondary); }
    .empty-cond { padding: 10px 12px; border-radius: 10px; font-size: 13px; color: var(--text-secondary); background-color: var(--color-container); }
    .preview { padding: 12px; border-radius: 12px; background-color: var(--color-container); box-shadow: var(--shadow-border-xs); }
    .problem { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--color-orange-600); }
    :host-context([data-theme='dark']) .problem { color: var(--color-orange-400); }
    .footer-note { margin-right: auto; align-self: center; }
    @media (max-width: 640px) {
      .cond, .cond--valueless { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 32px; }
      .cond .value { grid-column: 1 / 3; }
      .act { grid-template-columns: minmax(0, 1fr) 32px; }
      .act .value { grid-column: 1 / 2; }
    }
  `,
  template: `
    <dialog #dialog class="drawer drawer--center" (cancel)="$event.preventDefault(); close()" (mousedown)="pressStart = $event.target"
      (click)="onBackdrop($event)">
      <div class="drawer-panel txd rule-panel">
        <header class="txd-top">
          <span class="txd-eyebrow"><relay-icon name="workflow" />{{ rule() ? 'Editar regla' : 'Nueva regla' }}</span>
          <span class="txd-status" aria-live="polite">
            @if (saving()) {
              <relay-icon name="loader-circle" class="spin" />Guardando
            }
          </span>
          <button type="button" class="icon-button" aria-label="Cerrar" (click)="close()"><relay-icon name="x" /></button>
        </header>

        <section class="rule-top">
          <input class="name" name="name" autofocus placeholder="Nombre de la regla (opcional)" aria-label="Nombre de la regla" [(ngModel)]="draft.name" />
          <div class="top-row">
            <div class="scope" role="radiogroup" aria-label="A qué movimientos se aplica">
              <button type="button" role="radio" [class.active]="!draft.effective_date" [attr.aria-checked]="!draft.effective_date"
                (click)="draft.effective_date = ''; touch()"><relay-icon name="layers" />Todos</button>
              <button type="button" role="radio" [class.active]="!!draft.effective_date" [attr.aria-checked]="!!draft.effective_date"
                (click)="draft.effective_date = draft.effective_date || today; touch()"><relay-icon name="calendar" />Desde una fecha</button>
            </div>
            @if (draft.effective_date) {
              <input class="date" type="date" aria-label="Aplicar a movimientos desde" [(ngModel)]="draft.effective_date" (ngModelChange)="touch()" />
            }
            <label class="active-toggle">
              Activa
              <input type="checkbox" class="txd-switch" [(ngModel)]="draft.active" (ngModelChange)="touch()" />
            </label>
          </div>
        </section>

        @if (error(); as message) {
          <p class="alert alert--error txd-alert" role="alert">{{ message }}</p>
        }

        <div class="txd-body">
          <section class="txd-card">
            <div class="card-title"><span class="kw kw--if">SI</span><strong>se cumplen todas estas condiciones</strong></div>
            @if (!options()) {
              <p class="skeleton skeleton-row">&nbsp;</p>
            } @else {
              @for (condition of draft.conditions; track condition.key; let first = $first) {
                @if (!first) {
                  <span class="joiner">y además</span>
                }
                @if (condition.sub) {
                  <div class="group">
                    <div class="group-head">
                      <span>Grupo: se cumple</span>
                      <span class="group-op" role="radiogroup" aria-label="Cómo se combinan">
                        <button type="button" role="radio" [class.active]="condition.operator === 'or'" [attr.aria-checked]="condition.operator === 'or'"
                          (click)="condition.operator = 'or'; touch()">alguna</button>
                        <button type="button" role="radio" [class.active]="condition.operator === 'and'" [attr.aria-checked]="condition.operator === 'and'"
                          (click)="condition.operator = 'and'; touch()">todas</button>
                      </span>
                      <button type="button" class="remove" style="margin-left: auto" aria-label="Quitar grupo" (click)="removeCondition(condition)">
                        <relay-icon name="trash-2" />
                      </button>
                    </div>
                    @for (sub of condition.sub; track sub.key; let firstSub = $first) {
                      @if (!firstSub) {
                        <span class="sub-joiner">{{ condition.operator === 'or' ? 'o' : 'y' }}</span>
                      }
                      <ng-container *ngTemplateOutlet="conditionRow; context: { $implicit: sub, parent: condition }" />
                    }
                    <div class="add-row">
                      <button type="button" class="add" [disabled]="condition.sub.length >= 20" (click)="addSub(condition)">
                        <relay-icon name="plus" />Condición en el grupo
                      </button>
                    </div>
                  </div>
                } @else {
                  <ng-container *ngTemplateOutlet="conditionRow; context: { $implicit: condition, parent: null }" />
                }
              } @empty {
                <p class="empty-cond">Sin condiciones: la regla se aplicará a <strong>todos</strong> los movimientos.</p>
              }
              <div class="add-row">
                <button type="button" class="add" (click)="addCondition()"><relay-icon name="plus" />Condición</button>
                <button type="button" class="add" (click)="addGroup()"><relay-icon name="layers" />Grupo «o»</button>
              </div>
            }
          </section>

          <section class="txd-card">
            <div class="card-title"><span class="kw kw--then">ENTONCES</span><strong>haz esto con cada movimiento</strong></div>
            @if (options(); as opts) {
              @for (action of draft.actions; track action.key) {
                <div class="act">
                  <select class="op-select" aria-label="Acción" [ngModel]="action.action_type" (ngModelChange)="setActionType(action, $event)">
                    @for (executor of opts.actions; track executor.key) {
                      <option [value]="executor.key" [disabled]="executor.key !== action.action_type && usedActions().has(executor.key)">
                        {{ actionLabel(executor.key, executor.label) }}
                      </option>
                    }
                  </select>
                  <relay-rule-value-input class="value" [key]="action.action_type" [type]="executorFor(action.action_type)?.type ?? 'text'"
                    [options]="executorFor(action.action_type)?.options ?? null" [value]="action.value" [label]="actionLabel(action.action_type, '')"
                    (changed)="action.value = $event; touch()" />
                  <button type="button" class="remove" aria-label="Quitar acción" [disabled]="draft.actions.length === 1" (click)="removeAction(action)">
                    <relay-icon name="trash-2" />
                  </button>
                </div>
              }
              <div class="add-row">
                <button type="button" class="add" [disabled]="draft.actions.length >= 8 || usedActions().size >= opts.actions.length" (click)="addAction()">
                  <relay-icon name="plus" />Acción
                </button>
              </div>
            }
          </section>

          <section class="txd-card">
            <h3 class="txd-card-title"><relay-icon name="sparkles" />Así se leerá</h3>
            <div class="preview"><relay-rule-sentence [rule]="previewRule()" [options]="options()" /></div>
          </section>
        </div>

        <footer class="txd-footer">
          @if (problem(); as text) {
            <span class="problem footer-note"><relay-icon name="triangle-alert" />{{ text }}</span>
          }
          <button type="button" class="button button--secondary" (click)="close()">Cancelar</button>
          <button type="button" class="button button--primary" [disabled]="saving() || !!problem() || !options()" (click)="save()">
            <relay-icon name="check" />{{ rule() ? 'Guardar cambios' : 'Crear regla' }}
          </button>
        </footer>
      </div>
    </dialog>

    <ng-template #conditionRow let-item let-parent="parent">
      <div class="cond">
        <select aria-label="Campo" [ngModel]="item.condition_type" (ngModelChange)="setField(item, $event)">
          @for (filter of options()!.conditions; track filter.key) {
            <option [value]="filter.key">{{ fieldLabel(filter.key, filter.label) }}</option>
          }
        </select>
        <select aria-label="Operador" [ngModel]="item.operator" (ngModelChange)="item.operator = $event; touch()">
          @for (operator of filterFor(item.condition_type)?.operators ?? []; track operator[1]) {
            <option [value]="operator[1]">{{ operatorLabel(operator[1], operator[0]) }}</option>
          }
        </select>
        @if (valueless(item.operator)) {
          <span class="hint value">—</span>
        } @else {
          <relay-rule-value-input class="value" [key]="item.condition_type" [type]="filterFor(item.condition_type)?.type ?? 'text'"
            [options]="filterFor(item.condition_type)?.options ?? null" [step]="filterFor(item.condition_type)?.number_step ?? 0.01"
            [value]="item.value" [label]="fieldLabel(item.condition_type, '')" (changed)="item.value = $event; touch()" />
        }
        <button type="button" class="remove" aria-label="Quitar condición" (click)="parent ? removeSub(parent, item) : removeCondition(item)">
          <relay-icon name="x" />
        </button>
      </div>
    </ng-template>
  `,
})
export class RuleEditor {
  private readonly rulesApi = inject(RulesApi);
  /** The rule to edit; null creates one. */
  readonly rule = input<Rule | null>(null);
  readonly options = input<RuleOptions | null>(null);
  readonly saved = output<{ rule: Rule; created: boolean }>();
  readonly closed = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected pressStart: EventTarget | null = null;
  protected readonly today = new Date().toISOString().slice(0, 10);
  protected draft: RuleDraft = draftFromRule(null, null);
  /** Bumped on every edit so computed views of the (mutable) draft refresh. */
  private readonly version = signal(0);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly previewRule = computed(() => {
    this.version();
    const payload = draftPayload(this.draft);
    return {
      effective_date: this.draft.effective_date || null,
      conditions: this.draft.conditions.map((item) => ({
        condition_type: item.sub ? 'compound' : item.condition_type,
        operator: item.operator,
        value: item.sub ? null : item.value || null,
        sub_conditions: (item.sub ?? []).map((sub) => ({ condition_type: sub.condition_type, operator: sub.operator, value: sub.value || null, sub_conditions: [] })),
      })),
      actions: (payload['actions'] as { action_type: string; value?: string }[]).map((item) => ({ action_type: item.action_type, value: item.value ?? null })),
    };
  });
  protected readonly problem = computed(() => {
    this.version();
    return draftProblem(this.draft, this.options());
  });
  protected readonly usedActions = computed(() => {
    this.version();
    return new Set(this.draft.actions.map((item) => item.action_type));
  });

  constructor() {
    afterNextRender(() => {
      this.draft = draftFromRule(this.rule(), this.options());
      this.touch();
      this.dialog().nativeElement.showModal();
    });
  }

  protected touch(): void {
    this.version.update((value) => value + 1);
  }

  protected filterFor(key: string) {
    return this.options()?.conditions.find((item) => item.key === key);
  }

  protected executorFor(key: string) {
    return this.options()?.actions.find((item) => item.key === key);
  }

  protected fieldLabel(key: string, fallback: string): string {
    return FIELD_LABELS[key] ?? fallback;
  }

  protected operatorLabel(key: string, fallback: string): string {
    return OPERATOR_LABELS[key] ?? fallback;
  }

  protected actionLabel(key: string, fallback: string): string {
    return ACTION_LABELS[key] ?? fallback;
  }

  protected valueless(operator: string): boolean {
    return VALUELESS.has(operator);
  }

  protected setField(item: DraftCondition, key: string): void {
    const fresh = blankCondition(this.options(), key);
    item.condition_type = fresh.condition_type;
    item.operator = fresh.operator;
    item.value = fresh.value;
    this.touch();
  }

  protected setActionType(action: DraftAction, key: string): void {
    const fresh = blankAction(this.options(), key);
    action.action_type = fresh.action_type;
    action.value = fresh.value;
    this.touch();
  }

  protected addCondition(): void {
    this.draft.conditions.push(blankCondition(this.options()));
    this.touch();
  }

  protected addGroup(): void {
    this.draft.conditions.push(blankGroup(this.options()));
    this.touch();
  }

  protected addSub(group: DraftCondition): void {
    group.sub?.push(blankCondition(this.options()));
    this.touch();
  }

  protected removeCondition(item: DraftCondition): void {
    this.draft.conditions = this.draft.conditions.filter((candidate) => candidate !== item);
    this.touch();
  }

  protected removeSub(group: DraftCondition, item: DraftCondition): void {
    if (!group.sub) return;
    group.sub = group.sub.filter((candidate) => candidate !== item);
    if (!group.sub.length) this.removeCondition(group);
    this.touch();
  }

  protected addAction(): void {
    const free = this.options()?.actions.find((executor) => !this.usedActions().has(executor.key));
    if (!free) return;
    this.draft.actions.push(blankAction(this.options(), free.key));
    this.touch();
  }

  protected removeAction(action: DraftAction): void {
    this.draft.actions = this.draft.actions.filter((candidate) => candidate !== action);
    this.touch();
  }

  protected async save(): Promise<void> {
    if (this.problem()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const current = this.rule();
      const rule = current ? await this.rulesApi.update(current, this.draft) : await this.rulesApi.create(this.draft);
      this.saved.emit({ rule, created: !current });
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected close(): void {
    const dialog = this.dialog().nativeElement;
    dialog.classList.add('closing');
    setTimeout(() => {
      dialog.close();
      this.closed.emit();
    }, 120);
  }

  protected onBackdrop(event: MouseEvent): void {
    const dialog = this.dialog().nativeElement;
    if (event.target === dialog && this.pressStart === dialog) this.close();
  }
}
