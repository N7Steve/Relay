import { Component, ElementRef, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import type { PendingChange } from '../../../core/settings';
import { Icon } from '../../../shared/icon';
import { Feedback, SECTION_STYLES, formatDateTime } from '../shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from '../ui';
import { proposalSummary, statusInfo } from './labels';
import { PendingChangeDetail } from './pending-change-detail';
import { PendingChangesStore } from './store';

/**
 * Changes an MCP assistant proposed (classic settings/pending_changes): the
 * ones waiting for approval first, the history below. A proposal opens in
 * place (?change=<id>) with its full detail and the approve / discard buttons.
 */
@Component({
  selector: 'relay-settings-pending-changes',
  host: { '[class.is-loading]': '!changeId() && !feedback.ready()' },
  imports: [Icon, SettingsHead, CardHead, Callout, SettingsSkeleton, PendingChangeDetail],
  styles: [
    SECTION_STYLES,
    `
      .pending-card { box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--color-orange-500) 35%, transparent);
        background-color: color-mix(in oklab, var(--color-orange-500) 5%, var(--color-container)); }
      .proposal { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 14px; width: 100%; padding: 14px 16px;
        border: 0; border-top: 1px solid var(--border-primary); color: inherit; text-align: left; background-color: transparent; cursor: pointer;
        transition: background-color 120ms ease; }
      .proposal:first-child { border-top: 0; }
      .proposal:hover { background-color: var(--color-container-hover); }
      .proposal:last-child { border-radius: 0 0 var(--radius-xl) var(--radius-xl); }
      .proposal .set-text small { overflow: hidden; text-overflow: ellipsis; }
      .side { display: flex; align-items: center; gap: 10px; }
      .side > relay-icon { color: var(--text-subdued); }
      .review { pointer-events: none; }
      .empty-row { display: flex; align-items: center; gap: 14px; padding: 14px 16px; }
      @media (max-width: 640px) {
        .proposal { grid-template-columns: auto minmax(0, 1fr); }
        .side { grid-column: 2; }
      }
    `,
  ],
  template: `
    @if (changeId(); as id) {
      <relay-pending-change-detail [id]="id" (back)="close()" (reviewed)="reload()" />
    } @else {
      <relay-settings-head icon="list-checks" tone="orange" title="Cambios pendientes"
        subtitle="Lo que un asistente (MCP) propone hacer en tus datos. Revisa cada propuesta: nada cambia hasta que la apruebes.">
        <button type="button" class="button button--secondary" [disabled]="feedback.busy()" (click)="reload()"><relay-icon name="refresh-cw" />Actualizar</button>
      </relay-settings-head>
      @if (!feedback.ready()) {
        <relay-settings-skeleton shape="label card:2 label card:4" />
      }
      @if (feedback.error(); as message) {
        <relay-callout kind="danger">{{ message }}</relay-callout>
      }

      <p class="group-label">Pendientes de aprobación</p>
      <section class="card" [class.pending-card]="pending().length">
        <relay-card-head icon="clock" tone="orange" title="Por revisar" [count]="pending().length" [divided]="true"
          [subtitle]="pending().length ? 'Ábrelas para ver exactamente qué cambiará antes de aprobar o descartar.' : ''" />
        <div class="set-list">
          @for (proposal of pending(); track proposal.id) {
            <button type="button" class="proposal tone-orange" (click)="open(proposal)">
              <span class="set-icon"><relay-icon name="list-checks" /></span>
              <span class="set-text">
                <strong>{{ proposal.credential_name || 'Asistente' }}</strong>
                <small>{{ summary(proposal) }} · {{ operations(proposal) }}</small>
                <small>{{ dateTime(proposal.created_at) }}@if (proposal.connection_unavailable) { · la conexión ya no está disponible }</small>
              </span>
              <span class="side">
                <span class="button button--primary button--small review">Revisar</span>
                <relay-icon name="chevron-right" />
              </span>
            </button>
          } @empty {
            <div class="empty-row">
              <span class="set-icon tone-green"><relay-icon name="circle-check" /></span>
              <span class="set-text"><strong>Nada pendiente</strong>
                <small>Cuando un asistente proponga cambios mediante MCP, aparecerán aquí para que los revises.</small></span>
            </div>
          }
        </div>
      </section>

      <p class="group-label">Historial</p>
      <section class="card">
        <relay-card-head icon="archive" tone="gray" title="Propuestas anteriores" subtitle="Las 50 más recientes." [count]="history().length" [divided]="true" />
        <div class="set-list">
          @for (proposal of history(); track proposal.id) {
            <button type="button" class="proposal" [class]="'proposal ' + status(proposal).tone" (click)="open(proposal)">
              <span class="set-icon"><relay-icon [name]="status(proposal).icon" /></span>
              <span class="set-text">
                <strong>{{ proposal.credential_name || 'Asistente' }}</strong>
                <small>{{ summary(proposal) }} · {{ operations(proposal) }}</small>
                <small>{{ dateTime(proposal.created_at) }}</small>
              </span>
              <span class="side">
                <span class="tag-soft">{{ status(proposal).label }}</span>
                <relay-icon name="chevron-right" />
              </span>
            </button>
          } @empty {
            <p class="empty" style="padding: 14px 16px">Todavía no hay propuestas anteriores.</p>
          }
        </div>
      </section>
    }
  `,
})
export class PendingChangesSection {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly store = inject(PendingChangesStore);
  protected readonly feedback = new Feedback();
  /** The proposal open in detail (?change=). */
  protected readonly changeId = toSignal(this.route.queryParamMap.pipe(map((params) => params.get('change'))));
  private readonly all = computed(() => this.store.proposals() ?? []);
  protected readonly pending = computed(() => this.all().filter((proposal) => proposal.status === 'pending'));
  protected readonly history = computed(() => this.all().filter((proposal) => proposal.status !== 'pending'));
  protected readonly dateTime = formatDateTime;
  protected readonly summary = proposalSummary;
  protected readonly status = (proposal: PendingChange) => statusInfo(proposal.status);

  constructor() {
    void this.feedback.load(async () => {
      await this.store.refresh();
    });
  }

  protected operations(proposal: PendingChange): string {
    const count = proposal.operations_count;
    const applied = proposal.applied_count ? ` (${proposal.applied_count} aplicadas)` : '';
    return `${count} ${count === 1 ? 'operación' : 'operaciones'}${applied}`;
  }

  protected open(proposal: PendingChange): void {
    this.navigate(proposal.id);
  }

  protected close(): void {
    this.navigate(null);
    void this.reload();
  }

  protected async reload(): Promise<void> {
    await this.feedback.run(null, async () => {
      await this.store.refresh();
    });
  }

  private navigate(change: string | null): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { change }, queryParamsHandling: 'merge' });
    this.host.nativeElement.closest('.main')?.scrollTo({ top: 0 });
  }
}
