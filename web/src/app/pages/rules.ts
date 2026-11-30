import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../core/api';
import { Finance } from '../core/finance';
import { Transactions } from '../core/transactions';
import { searchable } from '../shared/category-picker';
import { Icon } from '../shared/icon';
import { RuleApplyDialog } from './rules/apply-dialog';
import { RuleEditor } from './rules/editor';
import { ACTION_LABELS, type Rule, type RuleOptions, type RuleRun, RulesApi, describeCondition } from './rules/model';
import { RuleSentence } from './rules/sentence';
import { ConfirmDialog } from './settings/confirm-dialog';
import { SECTION_STYLES, formatDateTime } from './settings/shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './settings/ui';

export { describeCondition } from './rules/model';

type Filter = 'all' | 'active' | 'inactive';
type Sort = 'name' | 'updated';

interface ApplyTarget {
  rule: Rule | null;
  /** The rule was just created: offer to run it on existing transactions. */
  fresh: boolean;
  count: number | null | undefined;
}

const RUN_STATUS: Record<RuleRun['status'], { label: string; icon: string; tone: string }> = {
  success: { label: 'Completada', icon: 'circle-check', tone: 'var(--color-green-500)' },
  pending: { label: 'En curso', icon: 'loader-circle', tone: 'var(--color-orange-500)' },
  failed: { label: 'Error', icon: 'circle-x', tone: 'var(--color-red-500)' },
};

/** Text a rule can be found by: its name and its sentence. */
export function ruleSearchText(rule: Rule): string {
  const conditions = rule.conditions.map((condition) => describeCondition(condition)).join(' ');
  const actions = rule.actions.map((action) => ACTION_LABELS[action.action_type] ?? action.action_type).join(' ');
  return searchable(`${rule.name ?? ''} ${conditions} ${actions}`);
}

/**
 * Rules inside settings, like classic Relay: each rule reads as a sentence
 * ("Si … → …"), with an active switch, apply now, edit and delete; apply
 * all, delete all, and the history of runs.
 */
@Component({
  selector: 'relay-rules',
  host: { '[class.is-loading]': '!ready()' },
  imports: [FormsModule, Icon, SettingsHead, CardHead, Callout, RuleSentence, RuleEditor, RuleApplyDialog, ConfirmDialog, SettingsSkeleton],
  styles: [
    SECTION_STYLES,
    `
      .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .search { display: flex; align-items: center; gap: 8px; flex: 1 1 220px; min-width: 0; height: 36px; padding: 0 12px; border-radius: 10px;
        color: var(--text-secondary); background-color: var(--color-surface-inset); }
      .search input { flex: 1; min-width: 0; border: 0; outline: none; font: inherit; font-size: 14px; color: var(--text-primary); background: transparent; }
      .seg { display: inline-flex; padding: 3px; border-radius: 10px; background-color: var(--color-surface-inset); }
      .seg button { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border: 0; border-radius: 7px; font-size: 13px;
        color: var(--text-secondary); background: transparent; cursor: pointer; white-space: nowrap; }
      .seg button.active { color: var(--text-primary); font-weight: var(--font-weight-medium); background-color: var(--color-container);
        box-shadow: var(--shadow-border-xs); }
      .seg .n { font-size: 11.5px; color: var(--text-subdued); }
      .list { display: flex; flex-direction: column; margin: 0 -16px -16px; }
      .rule { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 14px; align-items: start; padding: 16px;
        border-top: 1px solid var(--border-primary); transition: background-color 120ms ease; }
      .rule:hover { background-color: var(--color-container-hover); }
      .rule--off .rule-body { opacity: 0.62; }
      .rule .switch { margin-top: 2px; }
      .rule-body { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
      .rule-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .rule-title h3 { font-size: 15px; font-weight: var(--font-weight-semibold); letter-spacing: -0.005em; }
      .rule-title .unnamed { color: var(--text-secondary); font-weight: var(--font-weight-medium); font-style: italic; }
      .rule-side { display: flex; align-items: center; gap: 4px; }
      .icon-action { display: grid; place-items: center; width: 34px; height: 34px; border: 0; border-radius: 9px; font-size: 16px;
        color: var(--text-secondary); background: transparent; cursor: pointer; }
      .icon-action:hover { color: var(--text-primary); background-color: var(--color-surface-inset); }
      .icon-action--run:hover { color: var(--color-indigo-500); background-color: color-mix(in oklab, var(--color-indigo-500) 12%, transparent); }
      .icon-action--danger:hover, .icon-action--confirm { color: var(--color-red-500); background-color: color-mix(in oklab, var(--color-red-500) 12%, transparent); }
      .expand { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; font-size: 12.5px;
        font-weight: var(--font-weight-medium); color: var(--text-secondary); background: transparent; cursor: pointer; }
      .expand:hover { color: var(--text-primary); }
      .expand relay-icon { transition: transform 160ms ease; }
      .expand[aria-expanded='true'] relay-icon { transform: rotate(180deg); }
      .empty-state { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 36px 16px 40px; text-align: center; }
      .empty-mark { display: grid; place-items: center; width: 56px; height: 56px; border-radius: 16px; font-size: 26px;
        color: var(--color-indigo-500); background-color: color-mix(in oklab, var(--color-indigo-500) 12%, transparent); }
      .empty-state h4 { font-size: 16px; font-weight: var(--font-weight-semibold); }
      .empty-state p { max-width: 46ch; font-size: 13.5px; color: var(--text-secondary); }
      .ideas { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 4px; }
      .idea { padding: 5px 12px; border-radius: 999px; font-size: 12.5px; color: var(--text-secondary); background-color: var(--color-surface-inset); }
      .run { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 16px;
        border-top: 1px solid var(--border-primary); }
      .run--failed { background-color: color-mix(in oklab, var(--color-red-500) 5%, transparent); }
      .run-status { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 999px; font-size: 16px;
        color: var(--tone); background-color: color-mix(in oklab, var(--tone) 12%, transparent); }
      .run-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .run-main strong { font-size: 14px; font-weight: var(--font-weight-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .run-main small { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12.5px; color: var(--text-secondary); }
      .run-error { font-size: 12.5px; color: var(--color-red-500); }
      .run-counts { display: flex; gap: 14px; }
      .run-count { display: flex; flex-direction: column; align-items: flex-end; min-width: 48px; }
      .run-count b { font-size: 15px; font-weight: var(--font-weight-semibold); font-variant-numeric: tabular-nums; }
      .run-count span { font-size: 10.5px; letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-subdued); }
      .run-count--changed b { color: var(--color-green-600); }
      .run-count--blocked b { color: var(--color-orange-500); }
      .more { display: flex; justify-content: center; padding: 12px 16px 0; border-top: 1px solid var(--border-primary); }
      .filter-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 6px 4px 10px; border: 0; border-radius: 999px; font-size: 12.5px;
        font-weight: var(--font-weight-medium); color: var(--color-indigo-500); background-color: color-mix(in oklab, var(--color-indigo-500) 12%, transparent);
        cursor: pointer; }
      .danger-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
      .danger-row p { font-size: 13px; color: var(--text-secondary); max-width: 60ch; }
      @media (max-width: 720px) {
        .rule { grid-template-columns: auto minmax(0, 1fr); }
        .rule-side { grid-column: 2; justify-content: flex-start; margin-left: -8px; }
        .run { grid-template-columns: auto minmax(0, 1fr); }
        .run-counts { grid-column: 2; justify-content: flex-start; }
        .run-count { align-items: flex-start; }
      }
    `,
  ],
  template: `
    <relay-settings-head icon="workflow" tone="indigo" title="Reglas"
      subtitle="Categoriza, etiqueta y ordena tus movimientos automáticamente al importarlos o sincronizarlos.">
      <button type="button" class="button button--secondary" [disabled]="busy() || !rules()?.length" (click)="openApplyAll()">
        <relay-icon name="play" />Aplicar todas
      </button>
      <button type="button" class="button button--primary" [disabled]="!options()" (click)="openEditor(null)">
        <relay-icon name="plus" />Nueva regla
      </button>
    </relay-settings-head>
    @if (!ready()) {
      <relay-settings-skeleton shape="stats:4 card:3 card:3" />
    }

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }
    @if (notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    @if (rules(); as all) {
      @if (all.length) {
        <dl class="kv">
          <div class="tone-indigo"><dt>Reglas</dt><dd>{{ all.length }}</dd></div>
          <div><dt>Activas</dt><dd style="color: var(--color-green-600)">{{ counts().active }}</dd></div>
          <div><dt>Inactivas</dt><dd>{{ counts().inactive }}</dd></div>
          <div>
            <dt>Afectarían ahora</dt>
            <dd>{{ totalAffected() === undefined ? '…' : totalAffected() === null ? '—' : totalAffected()!.toLocaleString('es-ES') }}</dd>
          </div>
        </dl>
      }
    }

    <section class="card">
      <relay-card-head icon="list-checks" tone="indigo" title="Tus reglas" [count]="rules()?.length ?? null"
        subtitle="Se ejecutan por orden cada vez que entra un movimiento nuevo." />
      @if (rules()?.length) {
        <div class="toolbar">
          <label class="search">
            <relay-icon name="search" />
            <input type="search" placeholder="Buscar por nombre, comercio, texto…" aria-label="Buscar reglas" [ngModel]="query()" (ngModelChange)="query.set($event)" />
          </label>
          <div class="seg" role="radiogroup" aria-label="Estado">
            @for (option of filters; track option.value) {
              <button type="button" role="radio" [class.active]="filter() === option.value" [attr.aria-checked]="filter() === option.value"
                (click)="filter.set(option.value)">{{ option.label }} <span class="n">{{ filterCount(option.value) }}</span></button>
            }
          </div>
          <div class="seg" role="radiogroup" aria-label="Orden">
            <button type="button" role="radio" [class.active]="sort() === 'name'" [attr.aria-checked]="sort() === 'name'" (click)="sort.set('name')">A–Z</button>
            <button type="button" role="radio" [class.active]="sort() === 'updated'" [attr.aria-checked]="sort() === 'updated'" (click)="sort.set('updated')">Recientes</button>
          </div>
        </div>
      }
      <div class="list">
        @if (rules() === null) {
          @for (row of [1, 2, 3]; track row) {
            <div class="rule"><span></span><p class="skeleton skeleton-row">&nbsp;</p><span></span></div>
          }
        } @else {
          @for (rule of visible(); track rule.id) {
            <article class="rule" [class.rule--off]="!rule.active">
              <button type="button" class="switch" role="switch" [attr.aria-checked]="rule.active" [disabled]="busy()"
                [attr.aria-label]="(rule.active ? 'Desactivar ' : 'Activar ') + (rule.name || 'regla')" (click)="toggleActive(rule)"></button>
              <div class="rule-body">
                <div class="rule-title">
                  @if (rule.name) {
                    <h3>{{ rule.name }}</h3>
                  } @else {
                    <h3 class="unnamed">Regla sin nombre</h3>
                  }
                  <span class="tag-soft" [class.tone-green]="rule.active">{{ rule.active ? 'Activa' : 'Pausada' }}</span>
                  @if (rule.effective_date) {
                    <span class="tag-soft tone-blue">Desde {{ shortDate(rule.effective_date) }}</span>
                  }
                </div>
                <relay-rule-sentence [rule]="rule" [options]="options()" [compact]="!expanded().has(rule.id)" />
                @if (isLong(rule)) {
                  <button type="button" class="expand" [attr.aria-expanded]="expanded().has(rule.id)" (click)="toggleExpanded(rule.id)">
                    {{ expanded().has(rule.id) ? 'Ver menos' : 'Ver la regla completa' }}<relay-icon name="chevron-down" />
                  </button>
                }
              </div>
              <div class="rule-side">
                <button type="button" class="icon-action icon-action--run" title="Aplicar ahora" aria-label="Aplicar ahora" [disabled]="busy()"
                  (click)="openApply(rule, false)"><relay-icon name="play" /></button>
                <button type="button" class="icon-action" title="Ver ejecuciones" aria-label="Ver ejecuciones" (click)="showRuns(rule)">
                  <relay-icon name="activity" />
                </button>
                <button type="button" class="icon-action" title="Editar" aria-label="Editar" [disabled]="!options()" (click)="openEditor(rule)">
                  <relay-icon name="pencil-line" />
                </button>
                <button type="button" class="icon-action icon-action--danger" [class.icon-action--confirm]="confirming() === rule.id"
                  [title]="confirming() === rule.id ? 'Pulsa otra vez para eliminar' : 'Eliminar'"
                  [attr.aria-label]="confirming() === rule.id ? 'Confirmar eliminación' : 'Eliminar'" [disabled]="busy()" (click)="remove(rule)">
                  <relay-icon [name]="confirming() === rule.id ? 'check' : 'trash-2'" />
                </button>
              </div>
            </article>
          } @empty {
            @if (rules()!.length) {
              <p class="empty" style="padding: 16px">Ninguna regla coincide con la búsqueda.</p>
            } @else {
              <div class="empty-state">
                <span class="empty-mark"><relay-icon name="workflow" /></span>
                <h4>Aún no tienes reglas</h4>
                <p>Una regla hace por ti lo que repites a mano: por ejemplo, poner «Supermercado» a todo lo que diga Mercadona.</p>
                <div class="ideas">
                  <span class="idea">Mercadona → Supermercado</span>
                  <span class="idea">Netflix → Suscripciones</span>
                  <span class="idea">Bizum de Ana → etiqueta Compartido</span>
                </div>
                <button type="button" class="button button--primary" [disabled]="!options()" (click)="openEditor(null)">
                  <relay-icon name="plus" />Crear tu primera regla
                </button>
              </div>
            }
          }
        }
      </div>
    </section>

    <section class="card">
      <relay-card-head icon="activity" tone="green" title="Ejecuciones recientes" [count]="runsTotal()"
        subtitle="Cada vez que una regla se aplica, a mano o al sincronizar.">
        @if (runsRule(); as rule) {
          <button type="button" class="filter-chip" (click)="showRuns(null)">
            {{ rule.name || 'Regla sin nombre' }}<relay-icon name="x" />
          </button>
        }
      </relay-card-head>
      <div class="list">
        @for (run of runs(); track run.id) {
          <div class="run" [class.run--failed]="run.status === 'failed'">
            <span class="run-status" [style.--tone]="status(run).tone" [title]="status(run).label">
              <relay-icon [name]="status(run).icon" [class.spin]="run.status === 'pending'" />
            </span>
            <div class="run-main">
              <strong>{{ run.rule_name || run.rule?.name || 'Regla sin nombre' }}</strong>
              <small>
                {{ dateTime(run.executed_at) }}
                <span class="tag-soft" [class.tone-blue]="run.execution_type === 'manual'" [class.tone-violet]="run.execution_type !== 'manual'">
                  {{ run.execution_type === 'manual' ? 'Manual' : 'Automática' }}
                </span>
                <span class="tag-soft" [style.--tone]="status(run).tone">{{ status(run).label }}</span>
              </small>
              @if (run.error_message) {
                <span class="run-error">{{ run.error_message }}</span>
              }
            </div>
            <div class="run-counts">
              <span class="run-count"><b>{{ run.transactions_queued }}</b><span>En cola</span></span>
              <span class="run-count"><b>{{ run.transactions_processed }}</b><span>Revisados</span></span>
              <span class="run-count run-count--changed"><b>{{ run.transactions_modified }}</b><span>Cambiados</span></span>
              <span class="run-count run-count--blocked"><b>{{ blocked(run) }}</b><span>Bloqueados</span></span>
            </div>
          </div>
        } @empty {
          <p class="empty" style="padding: 14px 16px">{{ runsLoaded() ? 'Todavía no se ha ejecutado ninguna regla.' : 'Cargando…' }}</p>
        }
        @if (runsNext()) {
          <div class="more"><button type="button" class="button button--secondary button--small" (click)="loadRuns(false)">Ver más</button></div>
        }
      </div>
    </section>

    @if (rules()?.length) {
      <section class="card card--danger">
        <relay-card-head icon="trash-2" tone="red" title="Zona de peligro" />
        <div class="danger-row">
          <p>Eliminar todas las reglas no cambia los movimientos ya categorizados, pero los nuevos dejarán de clasificarse solos.</p>
          <button type="button" class="button button--outline-danger" [disabled]="busy()" (click)="confirmDeleteAll.set(true)">
            <relay-icon name="trash-2" />Eliminar todas
          </button>
        </div>
      </section>
    }

    @if (editing(); as target) {
      <relay-rule-editor [rule]="target === 'new' ? null : target" [options]="options()" (saved)="onSaved($event)" (closed)="editing.set(null)" />
    }

    @if (applying(); as target) {
      <relay-rule-apply-dialog animate.leave="motion-dialog-leave"
        [title]="target.rule ? (target.fresh ? 'Regla creada' : 'Aplicar «' + (target.rule.name || 'regla sin nombre') + '»') : 'Aplicar todas las reglas'"
        [lead]="target.fresh ? '¿Quieres aplicarla ya a los movimientos que tienes? Si no, solo afectará a los nuevos.' :
          target.rule ? 'La regla se activará y cambiará los movimientos que cumplan sus condiciones.' : 'Todas las reglas se ejecutarán ahora sobre tus movimientos.'"
        [scope]="target.rule ? 'la regla' : 'alguna regla'" [count]="target.count" [busy]="busy()" [allowKeepLocks]="!!target.rule"
        [action]="target.rule ? 'Aplicar ahora' : 'Aplicar todas'" [cancelLabel]="target.fresh ? 'Ahora no' : 'Cancelar'"
        (confirmed)="apply(target, $event.ignoreLocks)" (cancelled)="applying.set(null)" />
    }

    @if (confirmDeleteAll()) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="Eliminar todas las reglas" [body]="'Se borrarán ' + (rules()?.length ?? 0) + ' reglas. No se puede deshacer.'"
        action="Eliminar todas" phrase="ELIMINAR" [busy]="busy()" (confirmed)="removeAll()" (cancelled)="confirmDeleteAll.set(false)" />
    }
  `,
})
export class RulesPage {
  private readonly rulesApi = inject(RulesApi);
  private readonly tx = inject(Transactions);
  private readonly finance = inject(Finance);
  protected readonly rules = signal<Rule[] | null>(null);
  protected readonly options = signal<RuleOptions | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly confirming = signal<string | null>(null);
  protected readonly expanded = signal(new Set<string>());
  protected readonly editing = signal<Rule | 'new' | null>(null);
  protected readonly applying = signal<ApplyTarget | null>(null);
  protected readonly confirmDeleteAll = signal(false);
  protected readonly totalAffected = signal<number | null | undefined>(undefined);
  protected readonly query = signal('');
  protected readonly filter = signal<Filter>('all');
  protected readonly sort = signal<Sort>('name');
  protected readonly filters: { value: Filter; label: string }[] = [
    { value: 'all', label: 'Todas' },
    { value: 'active', label: 'Activas' },
    { value: 'inactive', label: 'Pausadas' },
  ];
  protected readonly runs = signal<RuleRun[]>([]);
  protected readonly runsLoaded = signal(false);
  /** Rules and recent runs settled: the section shows its content at once. */
  protected readonly ready = computed(() => this.rules() !== null && this.runsLoaded());
  protected readonly runsNext = signal<number | null>(null);
  protected readonly runsTotal = signal<number | null>(null);
  protected readonly runsRule = signal<Rule | null>(null);
  protected readonly dateTime = formatDateTime;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly counts = computed(() => {
    const all = this.rules() ?? [];
    const active = all.filter((rule) => rule.active).length;
    return { active, inactive: all.length - active };
  });

  protected readonly visible = computed(() => {
    const query = searchable(this.query().trim());
    const filter = this.filter();
    const rules = (this.rules() ?? []).filter(
      (rule) => (filter === 'all' || (filter === 'active') === rule.active) && (!query || ruleSearchText(rule).includes(query)),
    );
    return this.sort() === 'name'
      ? [...rules].sort((a, b) => (a.name || '￿').localeCompare(b.name || '￿', 'es'))
      : [...rules].sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));
  });

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
    if (!this.finance.accounts()) void this.finance.refresh();
    void this.load();
    void this.loadRuns(true);
    void this.rulesApi
      .options()
      .then((options) => this.options.set(options))
      .catch((err: unknown) => this.error.set(errorMessage(err)));
  }

  protected filterCount(filter: Filter): number {
    const counts = this.counts();
    return filter === 'all' ? (this.rules()?.length ?? 0) : filter === 'active' ? counts.active : counts.inactive;
  }

  protected isLong(rule: Rule): boolean {
    return rule.conditions.length > 2 || rule.actions.length > 2 || !!rule.effective_date;
  }

  protected toggleExpanded(id: string): void {
    this.expanded.update((ids) => {
      const next = new Set(ids);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected shortDate(value: string): string {
    const [year, month, day] = value.split('-').map(Number);
    return new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(year, month - 1, day));
  }

  protected status(run: RuleRun) {
    return RUN_STATUS[run.status] ?? RUN_STATUS.pending;
  }

  protected blocked(run: RuleRun): number {
    return run.transactions_blocked ?? Math.max(0, run.transactions_processed - run.transactions_modified);
  }

  protected openEditor(rule: Rule | null): void {
    this.confirming.set(null);
    this.editing.set(rule ?? 'new');
  }

  protected onSaved(event: { rule: Rule; created: boolean }): void {
    this.editing.set(null);
    this.replace(event.rule);
    this.flash(event.created ? 'Regla creada' : 'Regla guardada');
    void this.refreshTotal();
    if (event.created) this.openApply(event.rule, true);
  }

  protected openApply(rule: Rule, fresh: boolean): void {
    const target: ApplyTarget = { rule, fresh, count: undefined };
    this.applying.set(target);
    this.rulesApi
      .affectedCount(rule.id)
      .then((count) => this.applying.update((current) => (current?.rule?.id === rule.id ? { ...current, count } : current)))
      .catch((err: unknown) => {
        this.applying.set(null);
        this.error.set(errorMessage(err));
      });
  }

  protected openApplyAll(): void {
    this.applying.set({ rule: null, fresh: false, count: this.totalAffected() ?? undefined });
    if (this.totalAffected() === undefined) {
      void this.rulesApi
        .totalAffectedCount()
        .then((count) => this.applying.update((current) => (current && !current.rule ? { ...current, count } : current)))
        .catch(() => this.applying.update((current) => (current && !current.rule ? { ...current, count: null } : current)));
    }
  }

  protected async apply(target: ApplyTarget, ignoreLocks: boolean): Promise<void> {
    await this.run(async () => {
      if (target.rule) {
        await this.rulesApi.apply(target.rule.id, ignoreLocks);
        this.replace({ ...target.rule, active: true });
        this.flash('Aplicando la regla; los movimientos se actualizarán en unos segundos.');
      } else {
        await this.rulesApi.applyAll(this.rules() ?? []);
        this.flash('Aplicando todas las reglas en segundo plano.');
      }
      this.applying.set(null);
      this.tx.revision.update((value) => value + 1);
      setTimeout(() => void this.loadRuns(true), 1500);
    });
  }

  protected async toggleActive(rule: Rule): Promise<void> {
    const active = !rule.active;
    this.replace({ ...rule, active });
    try {
      this.replace(await this.rulesApi.setActive(rule.id, active));
      void this.refreshTotal();
    } catch (err) {
      this.replace(rule);
      this.error.set(errorMessage(err));
    }
  }

  protected async remove(rule: Rule): Promise<void> {
    if (this.confirming() !== rule.id) {
      this.confirming.set(rule.id);
      return;
    }
    this.confirming.set(null);
    await this.run(async () => {
      await this.rulesApi.remove(rule.id);
      this.rules.update((rules) => (rules ?? []).filter((item) => item.id !== rule.id));
      if (this.runsRule()?.id === rule.id) this.showRuns(null);
      this.flash('Regla eliminada');
      void this.refreshTotal();
    });
  }

  protected async removeAll(): Promise<void> {
    await this.run(async () => {
      await this.rulesApi.removeAll(this.rules() ?? []);
      this.rules.set([]);
      this.confirmDeleteAll.set(false);
      this.showRuns(null);
      this.flash('Se han eliminado todas las reglas');
      this.totalAffected.set(0);
    });
  }

  protected showRuns(rule: Rule | null): void {
    this.runsRule.set(rule);
    void this.loadRuns(true);
  }

  protected async loadRuns(reset: boolean): Promise<void> {
    const page = reset ? 1 : (this.runsNext() ?? 1);
    try {
      const result = await this.rulesApi.runs(page, this.runsRule()?.id);
      this.runs.update((runs) => (reset ? result.items : [...runs, ...result.items]));
      this.runsNext.set(result.nextPage);
      this.runsTotal.set(result.total);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.runsLoaded.set(true);
    }
  }

  private replace(rule: Rule): void {
    this.rules.update((rules) => {
      const list = rules ?? [];
      return list.some((item) => item.id === rule.id) ? list.map((item) => (item.id === rule.id ? rule : item)) : [...list, rule];
    });
  }

  private flash(message: string): void {
    this.notice.set(message);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.notice.set(null), 4000);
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

  private async refreshTotal(): Promise<void> {
    try {
      this.totalAffected.set(await this.rulesApi.totalAffectedCount());
    } catch {
      this.totalAffected.set(null);
    }
  }

  private async load(): Promise<void> {
    try {
      this.rules.set(await this.rulesApi.list());
      void this.refreshTotal();
    } catch (err) {
      this.error.set(errorMessage(err));
      this.rules.set([]);
    }
  }
}
