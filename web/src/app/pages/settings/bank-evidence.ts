import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { BankEvidenceApi, type EvidenceSource } from '../../core/bank-evidence';
import { Icon } from '../../shared/icon';
import { type ManagedAccount, SettingsAdminApi } from './admin-api';
import { Feedback, SECTION_STYLES, formatDay } from './shared';
import { Callout, CardHead, SettingsHead, SettingsSkeleton } from './ui';

const EMPTY_FORM = { name: '', institution_name: '', account_identifier: '', currency: '', account_id: '' };

/**
 * Bank evidence sources: the original bank movements kept apart from the
 * ledger, each source optionally linked to one account. Opening a source
 * shows its movements (/bank-evidence/:id). ?account_id= opens that account's
 * source, or prepares one for it.
 */
@Component({
  selector: 'relay-settings-bank-evidence',
  host: { '[class.is-loading]': '!feedback.ready()' },
  imports: [FormsModule, RouterLink, Icon, SettingsHead, CardHead, Callout, SettingsSkeleton],
  styles: [SECTION_STYLES],
  template: `
    <relay-settings-head icon="landmark" tone="blue" title="Evidencia bancaria"
      subtitle="Movimientos originales del banco, conservados como histórico para consultar y conciliar. No cambian tus movimientos ni tus saldos." />
    @if (!feedback.ready()) {
      <relay-settings-skeleton shape="card:2 label card:3" />
    }
    @if (feedback.error(); as message) {
      <relay-callout kind="danger">{{ message }}</relay-callout>
    }
    @if (feedback.notice(); as message) {
      <relay-callout kind="success" toast>{{ message }}</relay-callout>
    }

    <relay-callout kind="info">Relay sigue siendo la referencia contable: la evidencia bancaria no crea, modifica ni empareja movimientos.
      La conciliación la haces tú, o un agente, comparando ambas capas.</relay-callout>

    <section class="card">
      <relay-card-head icon="plus" tone="blue" title="Nueva fuente" subtitle="Una cuenta tal como la ve el banco. Vincularla a una cuenta de Relay solo decide quién puede consultarla." />
      <form class="fields" (ngSubmit)="create()">
        <label class="form-field"><span class="form-field__label">Nombre</span>
          <input class="form-field__input" name="name" maxlength="120" required [(ngModel)]="form.name" /></label>
        <label class="form-field"><span class="form-field__label">Cuenta de Relay</span>
          <select class="form-field__input" name="account" [(ngModel)]="form.account_id" (ngModelChange)="accountPicked($event)">
            <option value="">Sin vincular</option>
            @for (account of linkable(); track account.id) {
              <option [value]="account.id">{{ account.name }}</option>
            }
          </select>
        </label>
        <label class="form-field"><span class="form-field__label">Entidad</span>
          <input class="form-field__input" name="institution" maxlength="120" [(ngModel)]="form.institution_name" /></label>
        <label class="form-field"><span class="form-field__label">Identificador (IBAN o últimos dígitos)</span>
          <input class="form-field__input" name="identifier" maxlength="64" [(ngModel)]="form.account_identifier" /></label>
        <label class="form-field"><span class="form-field__label">Moneda</span>
          <input class="form-field__input" name="currency" maxlength="3" placeholder="La de la cuenta" [(ngModel)]="form.currency" /></label>
        <div class="actions wide">
          <button type="submit" class="button button--primary" [disabled]="feedback.busy() || !form.name.trim()"><relay-icon name="plus" />Crear fuente</button>
        </div>
      </form>
    </section>

    @for (group of groups(); track group.key) {
      <p class="group-label">{{ group.label }}</p>
      <section class="card">
        <div class="set-list">
          @for (source of group.items; track source.id) {
            <div class="set-row" [class.tone-blue]="source.account_id" [class.tone-gray]="!source.account_id">
              <span class="set-icon"><relay-icon [name]="source.archived ? 'archive' : source.account_id ? 'link-2' : 'landmark'" /></span>
              <span class="set-text">
                <strong>{{ source.name }}</strong>
                <small>{{ source.account_name ?? 'Sin vincular' }}{{ source.institution_name ? ' · ' + source.institution_name : '' }}
                  · {{ summary(source) }}</small>
              </span>
              <span class="set-control">
                <a class="button button--outline button--small" [routerLink]="['/bank-evidence', source.id]">Abrir</a>
              </span>
            </div>
          } @empty {
            <p class="empty" style="padding: 14px 16px">{{ group.empty }}</p>
          }
        </div>
      </section>
    }
  `,
})
export class BankEvidenceSection {
  private readonly evidence = inject(BankEvidenceApi);
  private readonly admin = inject(SettingsAdminApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly feedback = new Feedback();
  protected readonly sources = signal<EvidenceSource[]>([]);
  protected readonly accounts = signal<ManagedAccount[]>([]);
  /** Writable accounts without a source yet: an account has at most one. */
  protected readonly linkable = computed(() => {
    const taken = new Set(this.sources().map((source) => source.account_id));
    return this.accounts().filter((account) => account.capabilities.write && !taken.has(account.id));
  });
  protected readonly groups = computed(() => {
    const all = this.sources();
    return [
      { key: 'linked', label: 'Vinculadas a una cuenta', empty: 'Ninguna fuente está vinculada a una cuenta.', items: all.filter((item) => item.account_id && !item.archived) },
      { key: 'unlinked', label: 'Sin vincular', empty: 'No hay fuentes sin vincular.', items: all.filter((item) => !item.account_id && !item.archived) },
      { key: 'archived', label: 'Archivadas', empty: '', items: all.filter((item) => item.archived) },
    ].filter((group) => group.key === 'linked' || group.items.length);
  });
  protected form = { ...EMPTY_FORM };

  constructor() {
    void this.feedback.load(async () => {
      const [sources, accounts] = await Promise.all([this.evidence.sources({ include_archived: true }), this.admin.accounts()]);
      this.sources.set(sources);
      this.accounts.set(accounts);
      const wanted = this.route.snapshot.queryParamMap.get('account_id');
      if (!wanted) return;
      const existing = sources.find((source) => source.account_id === wanted);
      if (existing) {
        await this.router.navigate(['/bank-evidence', existing.id], { replaceUrl: true });
      } else if (this.linkable().some((account) => account.id === wanted)) {
        this.form.account_id = wanted;
        this.accountPicked(wanted);
      }
    });
  }

  protected accountPicked(id: string): void {
    const account = this.accounts().find((item) => item.id === id);
    if (!account) return;
    if (!this.form.name.trim()) this.form.name = account.name;
    if (!this.form.institution_name.trim() && account.institution_name) this.form.institution_name = account.institution_name;
  }

  protected summary(source: EvidenceSource): string {
    if (!source.records_count) return 'sin movimientos';
    const count = `${source.records_count.toLocaleString('es-ES')} ${source.records_count === 1 ? 'movimiento' : 'movimientos'}`;
    return `${count} · ${formatDay(source.first_booked_on)} – ${formatDay(source.last_booked_on)}`;
  }

  protected async create(): Promise<void> {
    const values = Object.fromEntries(Object.entries(this.form).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
    if (values['currency']) values['currency'] = values['currency'].toUpperCase();
    let created: EvidenceSource | null = null;
    const ok = await this.feedback.run(null, async () => {
      created = await this.evidence.create(values as { name: string });
    });
    if (ok && created) await this.router.navigate(['/bank-evidence', (created as EvidenceSource).id]);
  }
}
