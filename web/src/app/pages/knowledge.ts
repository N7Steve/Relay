import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  CHANNEL_LABELS,
  Curation,
  KNOWLEDGE_STATUS_LABELS,
  KNOWLEDGE_TOPICS,
  type KnowledgeDraft,
  type KnowledgeEntry,
  type KnowledgeStatus,
  type KnowledgeSummary,
  type KnowledgeTopic,
  draftFrom,
  emptyDraft,
  parseConcepts,
  topicLabel,
} from '../core/curation';
import { Finance } from '../core/finance';
import { Icon } from '../shared/icon';
import { CatalogDialog } from './settings/catalog-dialog';
import { ConfirmDialog } from './settings/confirm-dialog';
import { Feedback, SECTION_STYLES, formatDateTime } from './settings/shared';
import { Callout, CardHead } from './settings/ui';

type StatusFilter = '' | KnowledgeStatus;

/**
 * Conocimiento: the semantic knowledge agents read before syncing an account
 * and extend after reviewing the user's corrections. Separate from the MCP
 * instructions, which say how to operate Relay rather than how to read the
 * user's movements. Writes here are immediate; an agent's go through approval.
 */
@Component({
  selector: 'relay-knowledge',
  host: { class: 'motion-children' },
  imports: [FormsModule, Icon, CardHead, Callout, CatalogDialog, ConfirmDialog],
  styles: [
    SECTION_STYLES,
    `
      :host { display: flex; flex-direction: column; gap: 16px; }
      .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
      .filters .search { flex: 1 1 220px; }
      .filters select { width: auto; min-width: 160px; }
      .kv { margin: 0; }
      .entries { display: flex; flex-direction: column; gap: 10px; }
      .entry { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-radius: 12px; background-color: var(--color-container);
        box-shadow: var(--shadow-border-xs); border-left: 3px solid var(--tone); }
      .entry[data-status='hypothesis'] { border-left-style: dashed; }
      .entry-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .entry-head h3 { margin: 0; font-size: 15px; font-weight: var(--font-weight-semibold); }
      .entry-actions { display: flex; gap: 6px; margin-left: auto; }
      .entry p { margin: 0; font-size: 13.5px; line-height: 1.5; white-space: pre-line; }
      .examples { color: var(--text-secondary); }
      .concepts { display: flex; flex-wrap: wrap; gap: 6px; }
      .concept { padding: 2px 8px; border-radius: 6px; font-family: var(--font-mono, ui-monospace, monospace); font-size: 12px;
        background-color: var(--color-surface-inset); }
      .meta { font-size: 12px; color: var(--text-subdued); }
      .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .grid .wide { grid-column: 1 / -1; }
      .hint { margin: 0; font-size: 12.5px; color: var(--text-secondary); }
      .left { margin-right: auto; }
      @media (max-width: 640px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    `,
  ],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Asistentes</p>
        <h1>Conocimiento</h1>
        <p class="muted">Cómo interpretar, nombrar, clasificar y agrupar tus movimientos. Es personal: solo lo ven tú y los asistentes que actúan
          en tu nombre, que lo consultan antes de sincronizar una cuenta y proponen mejoras cuando revisan tus correcciones.</p>
      </div>
      <button type="button" class="button button--primary" (click)="startNew()"><relay-icon name="plus" />Nueva entrada</button>
    </header>

    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    @if (overlap(); as related) {
      <relay-callout kind="warning">
        Comparte conceptos con: {{ overlapTitles(related) }}. Revisa que no se dupliquen ni se contradigan.
      </relay-callout>
    }

    <dl class="kv">
      <div><dt>Validadas</dt><dd>{{ counts().validated }}</dd></div>
      <div><dt>Hipótesis por confirmar</dt><dd>{{ counts().hypothesis }}</dd></div>
      <div><dt>Específicas de una cuenta</dt><dd>{{ counts().scoped }}</dd></div>
    </dl>

    <section class="card">
      <relay-card-head icon="lightbulb" tone="yellow" title="Entradas" [count]="entries()?.length ?? 0"
        subtitle="Validada: convención confirmada que los asistentes aplican. Hipótesis: patrón pendiente de confirmar que no aplican como regla." />
      <div class="filters">
        <label class="search">
          <relay-icon name="search" />
          <input type="search" placeholder="Buscar en títulos, textos y conceptos…" aria-label="Buscar conocimiento"
            [ngModel]="query()" (ngModelChange)="query.set($event)" />
        </label>
        <div class="segmented segmented--small" role="radiogroup" aria-label="Estado">
          @for (option of statusOptions; track option.value) {
            <button type="button" role="radio" [class.active]="status() === option.value" [attr.aria-checked]="status() === option.value"
              (click)="status.set(option.value)">{{ option.label }}</button>
          }
        </div>
        <select class="select" aria-label="Tema" [ngModel]="topic()" (ngModelChange)="topic.set($event)">
          <option value="">Todos los temas</option>
          @for (option of topics; track option.value) {
            <option [value]="option.value">{{ option.label }}</option>
          }
        </select>
        <select class="select" aria-label="Ámbito" [ngModel]="scope()" (ngModelChange)="scope.set($event)">
          <option value="">Todo el conocimiento</option>
          <option value="global">Solo global</option>
          @for (account of accounts(); track account.id) {
            <option [value]="account.id">{{ account.name }}</option>
          }
        </select>
      </div>

      @if (visible(); as list) {
        <div class="entries">
          @for (entry of list; track entry.id) {
            <article class="entry" [attr.data-status]="entry.status"
              [style.--tone]="entry.status === 'validated' ? 'var(--color-green-500)' : 'var(--color-orange-500)'">
              <div class="entry-head">
                <h3 class="privacy-sensitive">{{ entry.title }}</h3>
                <span class="tag-soft" [class.tone-green]="entry.status === 'validated'" [class.tone-orange]="entry.status === 'hypothesis'">
                  <relay-icon [name]="entry.status === 'validated' ? 'badge-check' : 'circle-dashed'" />{{ statusLabel(entry.status) }}
                </span>
                <span class="tag-soft tone-gray">{{ topicName(entry.topic) }}</span>
                <span class="tag-soft tone-blue">{{ entry.account_name ?? 'Global' }}</span>
                @if (entry.capabilities.manage) {
                  <span class="entry-actions">
                    @if (entry.status === 'hypothesis') {
                      <button type="button" class="button button--secondary button--small" [disabled]="feedback.busy()" (click)="validate(entry)">
                        <relay-icon name="check" />Validar
                      </button>
                    }
                    <button type="button" class="icon-button" title="Editar" [attr.aria-label]="'Editar ' + entry.title" (click)="startEdit(entry)">
                      <relay-icon name="pencil-line" />
                    </button>
                    <button type="button" class="icon-button" title="Eliminar" [attr.aria-label]="'Eliminar ' + entry.title" (click)="deleting.set(entry)">
                      <relay-icon name="trash-2" />
                    </button>
                  </span>
                }
              </div>
              <p class="privacy-sensitive">{{ entry.body }}</p>
              @if (entry.examples) {
                <p class="examples privacy-sensitive"><strong>Ejemplo:</strong> {{ entry.examples }}</p>
              }
              @if (entry.concepts.length) {
                <div class="concepts" aria-label="Conceptos reconocibles">
                  @for (concept of entry.concepts; track concept) {
                    <span class="concept privacy-sensitive">{{ concept }}</span>
                  }
                </div>
              }
              <span class="meta">{{ meta(entry) }}</span>
            </article>
          } @empty {
            <p class="empty-list muted">
              {{ entries()?.length ? 'Ninguna entrada coincide con los filtros.' : 'Aún no hay conocimiento. Añade una convención o pide a tu asistente que revise tus correcciones.' }}
            </p>
          }
        </div>
      } @else {
        @for (row of [1, 2, 3]; track row) {
          <p class="skeleton skeleton-row">&nbsp;</p>
        }
      }
    </section>

    @if (editing(); as draft) {
      <relay-catalog-dialog animate.leave="motion-dialog-leave" [eyebrow]="editingEntry() ? 'Editar conocimiento' : 'Nuevo conocimiento'"
        icon="lightbulb" tone="var(--color-yellow-600)" [wide]="true" (closed)="close()">
        @if (dialogError(); as message) {
          <relay-callout kind="danger">{{ message }}</relay-callout>
        }
        <section class="txd-card">
          <div class="grid">
            <label class="form-field wide">
              <span class="form-field__label">Título</span>
              <input class="form-field__input" name="title" maxlength="120" required placeholder="Ej. Remuneración de la cuenta nómina" [(ngModel)]="draft.title" />
            </label>
            <label class="form-field wide">
              <span class="form-field__label">Qué significa o cómo tratarlo</span>
              <textarea class="form-field__input" name="body" rows="4" maxlength="4000" required
                placeholder="Ej. Las comisiones internacionales de un cargo de Suno se suman al gasto de la suscripción." [(ngModel)]="draft.body"></textarea>
            </label>
            <label class="form-field wide">
              <span class="form-field__label">Conceptos reconocibles (uno por línea)</span>
              <textarea class="form-field__input" name="concepts" rows="3" placeholder="LIQ. PROPIA CTA.&#10;SUNO" [(ngModel)]="draft.concepts"></textarea>
            </label>
            <p class="hint wide">Textos que aparecen en el concepto bancario, el comercio o la contraparte. Sirven para encontrar la entrada; no aplican nada por sí solos.</p>
            <label class="form-field wide">
              <span class="form-field__label">Ejemplos (opcional)</span>
              <textarea class="form-field__input" name="examples" rows="2" maxlength="4000" [(ngModel)]="draft.examples"></textarea>
            </label>
            <label class="form-field">
              <span class="form-field__label">Tema</span>
              <select class="form-field__input" name="topic" [(ngModel)]="draft.topic">
                @for (option of topics; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            </label>
            <label class="form-field">
              <span class="form-field__label">Ámbito</span>
              <select class="form-field__input" name="scope" [(ngModel)]="draft.account_id">
                <option [ngValue]="null">Global (todas tus cuentas)</option>
                @for (account of annotatable(); track account.id) {
                  <option [ngValue]="account.id">{{ account.name }}</option>
                }
              </select>
            </label>
            <label class="form-field wide">
              <span class="form-field__label">Estado</span>
              <select class="form-field__input" name="status" [(ngModel)]="draft.status">
                <option value="validated">Validada: convención confirmada</option>
                <option value="hypothesis">Hipótesis: pendiente de confirmar</option>
              </select>
            </label>
          </div>
        </section>
        <ng-container ngProjectAs="[dialog-actions]">
          <button type="button" class="button button--secondary left" (click)="close()">Cancelar</button>
          <button type="button" class="button button--primary" [disabled]="feedback.busy() || !draft.title.trim() || !draft.body.trim()" (click)="save(draft)">
            <relay-icon name="check" />Guardar
          </button>
        </ng-container>
      </relay-catalog-dialog>
    }

    @if (deleting(); as entry) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Eliminar esta entrada?" action="Eliminar" [busy]="feedback.busy()"
        [body]="'Los asistentes dejarán de tener en cuenta «' + entry.title + '». Los movimientos no cambian.'"
        (confirmed)="remove(entry)" (cancelled)="deleting.set(null)" />
    }
  `,
})
export class KnowledgePage {
  private readonly curation = inject(Curation);
  private readonly finance = inject(Finance);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly feedback = new Feedback();
  protected readonly topics = KNOWLEDGE_TOPICS;
  protected readonly statusOptions: { value: StatusFilter; label: string }[] = [
    { value: '', label: 'Todas' },
    { value: 'validated', label: 'Validadas' },
    { value: 'hypothesis', label: 'Hipótesis' },
  ];
  protected readonly entries = signal<KnowledgeEntry[] | null>(null);
  protected readonly query = signal('');
  protected readonly status = signal<StatusFilter>('');
  protected readonly topic = signal<'' | KnowledgeTopic>('');
  /** '' everything, 'global' only global entries, or an account id. */
  protected readonly scope = signal(this.route.snapshot.queryParamMap.get('account_id') ?? '');
  protected readonly editing = signal<KnowledgeDraft | null>(null);
  protected readonly editingEntry = signal<KnowledgeEntry | null>(null);
  protected readonly dialogError = signal<string | null>(null);
  protected readonly deleting = signal<KnowledgeEntry | null>(null);
  protected readonly overlap = signal<KnowledgeSummary[] | null>(null);
  protected readonly accounts = computed(() => this.finance.allAccounts());
  protected readonly annotatable = computed(() => this.accounts().filter((account) => account.capabilities.annotate));

  protected readonly counts = computed(() => {
    const list = this.entries() ?? [];
    return {
      validated: list.filter((entry) => entry.status === 'validated').length,
      hypothesis: list.filter((entry) => entry.status === 'hypothesis').length,
      scoped: list.filter((entry) => entry.account_id).length,
    };
  });

  protected readonly visible = computed(() => {
    const list = this.entries();
    if (!list) return null;
    const query = this.query().trim().toLocaleLowerCase('es');
    const scope = this.scope();
    return list.filter((entry) => {
      if (this.status() && entry.status !== this.status()) return false;
      if (this.topic() && entry.topic !== this.topic()) return false;
      if (scope === 'global' && entry.account_id) return false;
      if (scope && scope !== 'global' && entry.account_id && entry.account_id !== scope) return false;
      if (!query) return true;
      return [entry.title, entry.body, entry.examples ?? '', ...entry.concepts].some((text) => text.toLocaleLowerCase('es').includes(query));
    });
  });

  protected readonly statusLabel = (status: KnowledgeStatus) => KNOWLEDGE_STATUS_LABELS[status];
  protected readonly topicName = topicLabel;

  constructor() {
    void this.feedback.load(() => this.reload());
    effect(() => {
      const scope = this.scope();
      untracked(() => {
        const account = scope && scope !== 'global' ? scope : null;
        void this.router.navigate([], { queryParams: { account_id: account }, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });
  }

  protected meta(entry: KnowledgeEntry): string {
    const via = CHANNEL_LABELS[entry.last_channel] ?? 'Relay';
    const validated = entry.validated_at ? ` · validada el ${formatDateTime(entry.validated_at)}` : '';
    return `Actualizada el ${formatDateTime(entry.updated_at)} desde ${via}${validated}`;
  }

  protected overlapTitles(related: KnowledgeSummary[]): string {
    return related.map((entry) => `«${entry.title}»`).join(', ');
  }

  protected startNew(): void {
    const scope = this.scope();
    const account = scope && scope !== 'global' && this.annotatable().some((item) => item.id === scope) ? scope : null;
    this.editingEntry.set(null);
    this.dialogError.set(null);
    this.editing.set(emptyDraft(account));
  }

  protected startEdit(entry: KnowledgeEntry): void {
    this.editingEntry.set(entry);
    this.dialogError.set(null);
    this.editing.set(draftFrom(entry));
  }

  protected close(): void {
    this.editing.set(null);
    this.editingEntry.set(null);
  }

  protected async save(draft: KnowledgeDraft): Promise<void> {
    const current = this.editingEntry();
    if (parseConcepts(draft.concepts).some((concept) => concept.length > 120)) {
      this.dialogError.set('Cada concepto admite como máximo 120 caracteres.');
      return;
    }
    const result: { entry?: KnowledgeEntry } = {};
    const ok = await this.feedback.run(current ? 'Entrada actualizada' : 'Entrada añadida', async () => {
      result.entry = current ? await this.curation.updateKnowledge(current, draft) : await this.curation.createKnowledge(draft);
      await this.reload();
    });
    if (!ok) {
      this.dialogError.set(this.feedback.error());
      return;
    }
    const related = result.entry?.overlapping ?? [];
    this.overlap.set(related.length ? related : null);
    this.close();
  }

  protected async validate(entry: KnowledgeEntry): Promise<void> {
    await this.feedback.run('Entrada validada', async () => {
      await this.curation.setKnowledgeStatus(entry, 'validated');
      await this.reload();
    });
  }

  protected async remove(entry: KnowledgeEntry): Promise<void> {
    const ok = await this.feedback.run('Entrada eliminada', async () => {
      await this.curation.deleteKnowledge(entry.id);
      await this.reload();
    });
    if (ok) this.deleting.set(null);
  }

  private async reload(): Promise<void> {
    this.entries.set(await this.curation.searchKnowledge());
  }
}
