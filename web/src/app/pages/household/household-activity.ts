import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { errorMessage } from '../../core/api';
import { formatMoney, minorUnits, shortDate } from '../../core/format';
import {
  type ContributionDraft,
  type ContributionPurpose,
  type HouseholdCandidate,
  type HouseholdContribution,
  type HouseholdExpense,
  type HouseholdMemberRef,
  type HouseholdOverview,
  Households,
  PURPOSE_LABELS,
  fundingOptions,
} from '../../core/household';
import { toCents } from '../../core/planning';
import { Icon } from '../../shared/icon';
import { UserAvatar, userAvatarUrl } from '../../shared/user-avatar';
import { ConfirmDialog } from '../settings/confirm-dialog';

/**
 * Classic households/_activity (second half): the inflows still to classify,
 * the month's contributions (a collapsed detail; the chart above shows them)
 * and the household adjustments, with the classic write actions (record,
 * edit, remove, record all suggested). Compensations only appear when the
 * month has any.
 */
@Component({
  selector: 'relay-household-activity',
  imports: [NgTemplateOutlet, FormsModule, Icon, UserAvatar, ConfirmDialog],
  styles: `
    :host { display: flex; flex-direction: column; gap: 16px; }
    .head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
    h3 { font-size: 16px; font-weight: var(--font-weight-medium); }
    .items { display: flex; flex-direction: column; gap: 8px; }
    .item { display: flex; flex-direction: column; gap: 12px; padding: 12px; border-radius: 12px; background-color: var(--color-surface-inset); }
    .summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; text-align: left; }
    button.summary { padding: 0; border: 0; font: inherit; color: inherit; background: none; cursor: pointer; }
    .summary-text { display: flex; flex-direction: column; min-width: 0; font-size: 14px; }
    .summary-who { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .summary-who .avatar { width: 32px; height: 32px; overflow: hidden; font-size: 12px; }
    /* Detalle de aportaciones: closed by default, compact rows with dividers. */
    .detail { gap: 0; padding: 0; overflow: hidden; }
    .detail-toggle { display: flex; align-items: center; gap: 12px; width: 100%; padding: 14px 16px; border: 0; font: inherit; color: inherit;
      text-align: left; background: none; cursor: pointer; }
    .detail-toggle:hover { background-color: var(--color-surface-hover); }
    .detail-toggle .detail-title { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .detail-toggle .icon { color: var(--text-secondary); }
    .detail-toggle[aria-expanded='true'] .detail-caret { transform: rotate(180deg); }
    .detail-body { display: flex; flex-direction: column; padding: 4px 16px 12px; border-top: 1px solid var(--border-secondary); }
    .row { display: flex; flex-direction: column; gap: 10px; padding: 4px 0; border-top: 1px solid var(--divider); }
    .row:first-child { border-top: 0; }
    .row .summary { padding: 8px; margin: 0 -8px; width: calc(100% + 16px); border-radius: 8px; }
    .row button.summary:hover { background-color: var(--color-surface-hover); }
    .row form { padding: 12px; margin-bottom: 8px; border-radius: 12px; background-color: var(--color-surface-inset); }
    .summary-text strong { font-weight: var(--font-weight-medium); }
    .summary-end { display: flex; align-items: center; gap: 8px; }
    .summary-end .icon { color: var(--text-secondary); transition: transform 150ms ease; }
    .summary[aria-expanded='true'] .summary-end .icon { transform: rotate(180deg); }
    form { display: grid; gap: 8px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .candidate-form { grid-template-columns: 1fr 1fr 2fr auto; align-items: end; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; }
    @media (max-width: 720px) { .grid, .candidate-form { grid-template-columns: minmax(0, 1fr); } }
    .skeleton-item { height: 56px; }
  `,
  template: `
    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    @if (candidates()?.length) {
      <section class="card">
        <header class="head">
          <div>
            <h3>Pendientes de revisar</h3>
            <p class="muted small">Entradas de este mes que quedan por clasificar.</p>
          </div>
          @if (canWrite()) {
            <button type="button" class="button button--secondary" [disabled]="busy()" (click)="recordSuggested()">
              <relay-icon name="list-checks" />Registrar todas las sugeridas
            </button>
          }
        </header>
        <div class="items">
          @for (entry of candidates(); track entry.id) {
            <div class="item">
              <div class="summary">
                <span class="summary-text">
                  <strong class="truncate">{{ entry.name }}</strong>
                  <span class="muted small">{{ date(entry.date) }}@if (entry.suggested_contributor_id) { · Sugerida: {{ memberName(entry.suggested_contributor_id) }}}</span>
                </span>
                <span class="amount privacy-sensitive">{{ money(negate(entry.amount), entry.currency) }}</span>
              </div>
              @if (canWrite() && drafts()[entry.transaction_id]; as draft) {
                <form class="grid candidate-form" (ngSubmit)="save(entry.transaction_id)">
                  <label class="form-field">
                    <span class="form-field__label">Aportante</span>
                    <select class="form-field__input" name="contributor" required [ngModel]="draft.contributor_id"
                      (ngModelChange)="edit(entry.transaction_id, { contributor_id: $event })">
                      <option value="" disabled>Elige</option>
                      @for (member of members(); track member.user_id) {
                        <option [value]="member.user_id">{{ member.name }}</option>
                      }
                    </select>
                  </label>
                  <label class="form-field">
                    <span class="form-field__label">Destino</span>
                    <select class="form-field__input" name="purpose" [ngModel]="draft.purpose" (ngModelChange)="edit(entry.transaction_id, { purpose: $event })">
                      @for (purpose of purposes; track purpose.value) {
                        <option [value]="purpose.value">{{ purpose.label }}</option>
                      }
                    </select>
                  </label>
                  <label class="form-field">
                    <span class="form-field__label">Notas</span>
                    <input class="form-field__input" name="notes" maxlength="2000" autocomplete="off" [ngModel]="draft.notes"
                      (ngModelChange)="edit(entry.transaction_id, { notes: $event })" />
                  </label>
                  <button type="submit" class="button button--primary" [disabled]="busy() || !draft.contributor_id">Registrar</button>
                </form>
              }
            </div>
          }
        </div>
      </section>
    }

    <section class="card detail">
      <button type="button" class="detail-toggle" [attr.aria-expanded]="detailOpen()" aria-controls="household-contribution-detail"
        (click)="detailOpen.set(!detailOpen())">
        <span class="detail-title">
          <h3>Detalle de aportaciones</h3>
          <span class="muted small">
            @if (contributions(); as rows) {
              {{ rows.length === 1 ? '1 aportación' : rows.length + ' aportaciones' }} este mes@if (canWrite() && rows.length) { · abre una para cambiar su destino o añadir notas}
            } @else {
              Cargando…
            }
          </span>
        </span>
        @if (total(); as amount) {
          <span class="amount amount--income privacy-sensitive">{{ amount }}</span>
        }
        <relay-icon name="chevron-down" class="detail-caret" />
      </button>
      @if (detailOpen()) {
        <div id="household-contribution-detail" class="detail-body motion-expand" animate.leave="motion-collapse">
          @if (contributions(); as rows) {
            @for (row of rows; track row.id) {
              <div class="row">
                @if (canWrite()) {
                  <button type="button" class="summary" [attr.aria-expanded]="open() === row.transaction_id" (click)="toggle(row)">
                    <ng-container *ngTemplateOutlet="summary; context: { $implicit: row }" />
                  </button>
                } @else {
                  <div class="summary"><ng-container *ngTemplateOutlet="summary; context: { $implicit: row }" /></div>
                }
                @if (open() === row.transaction_id && drafts()[row.transaction_id]; as draft) {
                  <form class="motion-expand" animate.leave="motion-collapse" (ngSubmit)="save(row.transaction_id)">
                    <div class="grid">
                      <label class="form-field">
                        <span class="form-field__label">Aportante</span>
                        <select class="form-field__input" name="contributor" required [ngModel]="draft.contributor_id"
                          (ngModelChange)="edit(row.transaction_id, { contributor_id: $event })">
                          @for (member of members(); track member.user_id) {
                            <option [value]="member.user_id">{{ member.name }}</option>
                          }
                        </select>
                      </label>
                      <label class="form-field">
                        <span class="form-field__label">Destino</span>
                        <select class="form-field__input" name="purpose" [ngModel]="draft.purpose" (ngModelChange)="edit(row.transaction_id, { purpose: $event })">
                          @for (purpose of purposes; track purpose.value) {
                            <option [value]="purpose.value">{{ purpose.label }}</option>
                          }
                        </select>
                      </label>
                    </div>
                    @if (draft.purpose === 'specific') {
                      <label class="form-field">
                        <span class="form-field__label">Gasto financiado</span>
                        <select class="form-field__input" name="funded" [ngModel]="draft.funded_transaction_id ?? ''"
                          (ngModelChange)="edit(row.transaction_id, { funded_transaction_id: $event || null })">
                          <option value="">Ninguno</option>
                          @for (expense of funding(draft.funded_transaction_id); track expense.transaction_id) {
                            <option [value]="expense.transaction_id">{{ expenseLabel(expense) }}</option>
                          }
                        </select>
                      </label>
                    }
                    <label class="form-field">
                      <span class="form-field__label">Notas</span>
                      <input class="form-field__input" name="notes" maxlength="2000" autocomplete="off" [ngModel]="draft.notes"
                        (ngModelChange)="edit(row.transaction_id, { notes: $event })" />
                    </label>
                    <div class="actions">
                      <button type="button" class="button button--secondary" [disabled]="busy()" (click)="removing.set(row)">
                        <relay-icon name="undo-2" />Quitar aportación
                      </button>
                      <button type="submit" class="button button--primary" [disabled]="busy() || !draft.contributor_id">Guardar</button>
                    </div>
                  </form>
                }
              </div>
            } @empty {
              <p class="muted small">No hay aportaciones este mes.</p>
            }
          } @else {
            <div class="items"><p class="skeleton skeleton-item"></p><p class="skeleton skeleton-item"></p></div>
          }
        </div>
      }
    </section>

    @if (overview()?.adjustments; as adjustments) {
      @if (adjustments.length) {
        <section class="card">
          <header>
            <h3>Compensaciones</h3>
            <p class="muted small">Salidas marcadas como «Ajuste del hogar»: cambian el saldo de la cuenta, pero no cuentan en lo que cada uno aporta al fondo común.</p>
          </header>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th scope="col">Movimiento</th><th scope="col">Fecha</th><th scope="col">Importe</th></tr></thead>
              <tbody>
                @for (entry of adjustments; track entry.id) {
                  <tr>
                    <th scope="row">{{ entry.name }}</th>
                    <td>{{ date(entry.date) }}</td>
                    <td class="privacy-sensitive">{{ money(negate(entry.amount), entry.currency) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }
    }

    @if (removing(); as row) {
      <relay-settings-confirm animate.leave="motion-dialog-leave" title="¿Quitar la aportación?" body="El movimiento se conserva y deja de contar como aportación; Relay no volverá a registrarlo automáticamente."
        action="Quitar aportación" [busy]="busy()" (confirmed)="remove(row)" (cancelled)="removing.set(null)" />
    }

    <ng-template #summary let-row>
      <span class="summary-who">
        <span class="avatar" aria-hidden="true">
          <relay-user-avatar [src]="contributorPhoto(row.contributor_id)" [initials]="contributorInitials(row)" />
        </span>
        <span class="summary-text">
          <strong class="truncate">{{ row.contributor_name }} · {{ purposeLabel(row.purpose) }}</strong>
          <span class="muted small truncate">{{ date(row.date) }}@if (fundedName(row); as funded) { · Financia «{{ funded }}»}@if (row.notes) { · {{ row.notes }}}@if (row.excluded) { · Excluida de los totales}</span>
        </span>
      </span>
      <span class="summary-end">
        <span class="amount amount--income privacy-sensitive">{{ money(row.amount, row.currency) }}</span>
        @if (canWrite()) {
          <relay-icon name="chevron-down" />
        }
      </span>
    </ng-template>
  `,
})
export class HouseholdActivity {
  private readonly households = inject(Households);
  readonly overview = input.required<HouseholdOverview | null>();
  readonly members = input.required<HouseholdMemberRef[]>();
  readonly contributions = input.required<HouseholdContribution[] | null>();
  readonly candidates = input.required<HouseholdCandidate[] | null>();
  readonly accountId = input.required<string>();
  readonly month = input.required<Date>();
  readonly canWrite = input(false);
  /** After a successful write, with a confirmation message; the page reloads its data. */
  readonly changed = output<string>();

  /** The expense a specific contribution funds, when it is in this month's list. */
  protected fundedName(row: HouseholdContribution): string | null {
    if (row.purpose !== 'specific' || !row.funded_transaction_id) return null;
    return this.overview()?.expenses.find((expense) => expense.transaction_id === row.funded_transaction_id)?.name ?? 'un gasto concreto';
  }

  protected readonly purposes = (Object.keys(PURPOSE_LABELS) as ContributionPurpose[]).map((value) => ({ value, label: PURPOSE_LABELS[value] }));
  protected readonly open = signal<string | null>(null);
  /** «Detalle de aportaciones» starts closed: the chart above already shows them. */
  protected readonly detailOpen = signal(false);
  /** The month's contributions added up, when they share one currency. */
  protected readonly total = computed(() => {
    const rows = this.contributions() ?? [];
    const currencies = new Set(rows.map((row) => row.currency));
    if (!rows.length || currencies.size !== 1) return null;
    const currency = rows[0].currency;
    const units = minorUnits(currency);
    return formatMoney(rows.reduce((sum, row) => sum + toCents(row.amount, units), 0), currency);
  });
  protected readonly removing = signal<HouseholdContribution | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly edits = signal<Record<string, ContributionDraft>>({});
  protected readonly date = shortDate;

  /** Saved values, overlaid with what the user is editing. */
  protected readonly drafts = computed(() => {
    const drafts: Record<string, ContributionDraft> = {};
    for (const row of this.contributions() ?? []) {
      drafts[row.transaction_id] = {
        contributor_id: row.contributor_id,
        purpose: row.purpose,
        notes: row.notes ?? '',
        funded_transaction_id: row.funded_transaction_id,
      };
    }
    for (const entry of this.candidates() ?? []) {
      drafts[entry.transaction_id] = { contributor_id: entry.suggested_contributor_id ?? '', purpose: 'common', notes: '', funded_transaction_id: null };
    }
    return { ...drafts, ...this.edits() };
  });

  protected toggle(row: HouseholdContribution): void {
    this.open.set(this.open() === row.transaction_id ? null : row.transaction_id);
  }

  protected edit(transactionId: string, change: Partial<ContributionDraft>): void {
    const current = this.drafts()[transactionId];
    this.edits.update((edits) => ({ ...edits, [transactionId]: { ...current, ...change } }));
  }

  protected funding(linkedId: string | null) {
    return fundingOptions(this.overview()?.expenses ?? [], linkedId);
  }

  protected expenseLabel(expense: HouseholdExpense | { name: string; date: null }): string {
    if (!expense.date) return expense.name;
    const row = expense as HouseholdExpense;
    return `${shortDate(row.date)} · ${row.name} · ${this.money(row.amount, row.currency)}`;
  }

  protected memberName(userId: string): string {
    return this.members().find((member) => member.user_id === userId)?.name ?? '';
  }

  /** The contributor's profile picture, so each member's contributions are told apart; null shows the initials. */
  protected contributorPhoto(userId: string): string | null {
    const member = this.members().find((row) => row.user_id === userId);
    return member ? userAvatarUrl(member.user_id, member.avatar_key) : null;
  }

  protected contributorInitials(row: HouseholdContribution): string {
    return this.members().find((member) => member.user_id === row.contributor_id)?.initials || row.contributor_name.charAt(0);
  }

  protected purposeLabel(purpose: ContributionPurpose): string {
    return PURPOSE_LABELS[purpose] ?? purpose;
  }

  protected money(value: string, currency: string): string {
    return formatMoney(toCents(value, minorUnits(currency)), currency);
  }

  /** Inflows are stored as negative amounts. */
  protected negate(value: string): string {
    return value.startsWith('-') ? value.slice(1) : `-${value}`;
  }

  protected async save(transactionId: string): Promise<void> {
    const draft = this.drafts()[transactionId];
    if (!draft?.contributor_id) return;
    const existing = (this.contributions() ?? []).some((row) => row.transaction_id === transactionId);
    await this.run(existing ? 'Aportación actualizada' : 'Aportación registrada', async () => {
      await this.households.record(transactionId, draft);
      this.forget(transactionId);
      this.open.set(null);
    });
  }

  protected async remove(row: HouseholdContribution): Promise<void> {
    await this.run('Aportación retirada', async () => {
      await this.households.remove(row.transaction_id);
      this.forget(row.transaction_id);
      this.removing.set(null);
      this.open.set(null);
    });
  }

  protected async recordSuggested(): Promise<void> {
    let count = 0;
    const ok = await this.run(null, async () => {
      count = (await this.households.recordSuggested(this.accountId(), this.month())).recorded;
    });
    if (ok) this.changed.emit(count === 1 ? '1 aportación sugerida registrada' : `${count} aportaciones sugeridas registradas`);
  }

  private forget(transactionId: string): void {
    this.edits.update(({ [transactionId]: _, ...rest }) => rest);
  }

  private async run(success: string | null, action: () => Promise<void>): Promise<boolean> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
      if (success) this.changed.emit(success);
      return true;
    } catch (err) {
      this.error.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
