import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { errorMessage } from '../../core/api';
import { normalizeAmount, shortDate } from '../../core/format';
import {
  type LoanDetail,
  type LoanScenario,
  Loans,
  PREPAYMENT_MODES,
  type ScenarioInput,
  type ScenarioOutcome,
  indexName,
  loanAmount,
  loanMoney,
  loanPercent,
  monthLabel,
} from '../../core/loans';
import type { MoneyAmount } from '../../core/planning';
import { Icon } from '../../shared/icon';

type Field = keyof ScenarioInput;

const ROWS: { label: string; key: keyof ScenarioOutcome }[] = [
  { label: 'Próxima cuota', key: 'next_payment' },
  { label: 'Cuota tras el cambio', key: 'payment_after_change' },
  { label: 'Intereses por pagar', key: 'remaining_interest' },
  { label: 'Costes del cambio', key: 'costs' },
  { label: 'Coste total pendiente', key: 'total_cost' },
  { label: 'Fin del préstamo', key: 'payoff_date' },
];

/** Decimal fields accept "1.234,56" as typed in Spain; exported for tests. */
export function scenarioQuery(form: ScenarioInput): ScenarioInput {
  const query: ScenarioInput = { ...form };
  for (const key of ['index_shift', 'change_rate', 'change_spread', 'change_cost', 'prepayment_amount', 'prepayment_fee'] as const) {
    const value = (form[key] ?? '').trim();
    if (!value) {
      delete query[key];
      continue;
    }
    const negative = value.startsWith('-') || value.startsWith('−');
    // "10.000" is ten thousand in Spain, not ten.
    const grouped = /^[-−]?\d{1,3}(\.\d{3})+$/.test(value) ? value.replace(/\./g, '') : value;
    try {
      query[key] = `${negative ? '-' : ''}${normalizeAmount(grouped)}`;
    } catch {
      query[key] = value;
    }
  }
  if (!query.change_kind) {
    delete query.change_on;
    delete query.change_rate;
    delete query.change_spread;
    delete query.change_cost;
    delete query.keep_bonuses;
  }
  return query;
}

/** Classic Scenarios tab: what-if for an index shift, a change of terms and an extra repayment. Nothing is saved. */
@Component({
  selector: 'relay-loan-simulator',
  imports: [Icon],
  template: `
    @let data = loan();
    <div class="loan-section">
      <p class="alert alert--info"><relay-icon name="info" />
        <span>Compara el préstamo tal como está con un cambio de condiciones o una amortización anticipada. No se guarda nada.
          @if (result()?.latest_index; as index) {
            Base: {{ indexLabel(index.index_key, index.name) }} {{ percent(index.value) }} ({{ month(index.month) }}).
          }
        </span>
      </p>

      <div class="sim">
        <form class="card sim-form" (submit)="$event.preventDefault(); run()">
          <fieldset class="field">
            <legend>Amortización anticipada</legend>
            <div class="form-grid">
              <label class="form-field"><span class="form-field__label">Importe</span>
                <input class="form-field__input" inputmode="decimal" [value]="form().prepayment_amount ?? ''" (input)="set('prepayment_amount', $event)" placeholder="0,00" /></label>
              <label class="form-field"><span class="form-field__label">Fecha</span>
                <input class="form-field__input" type="date" [value]="form().prepayment_on ?? ''" (input)="set('prepayment_on', $event)" /></label>
              <label class="form-field"><span class="form-field__label">Modalidad</span>
                <select class="form-field__input" [value]="form().prepayment_mode" (change)="set('prepayment_mode', $event)">
                  <option value="reduce_term">Reducir plazo</option><option value="reduce_payment">Reducir cuota</option>
                </select></label>
              <label class="form-field"><span class="form-field__label">Comisión</span>
                <input class="form-field__input" inputmode="decimal" [value]="form().prepayment_fee ?? ''" (input)="set('prepayment_fee', $event)" placeholder="0,00" /></label>
            </div>
          </fieldset>

          @if (data.rate.structured) {
            <fieldset class="field">
              <legend>Euríbor</legend>
              <label class="form-field"><span class="form-field__label">Variación sobre el último valor (puntos)</span>
                <input class="form-field__input" type="number" step="0.25" min="-10" max="10" [value]="form().index_shift ?? '0'" (input)="set('index_shift', $event)" /></label>
              <p class="muted small">Se aplica a todas las revisiones futuras. Por ejemplo, 0,5 si crees que subirá medio punto.</p>
            </fieldset>

            <fieldset class="field">
              <legend>Cambio de condiciones</legend>
              <div class="form-grid">
                <label class="form-field"><span class="form-field__label">Nuevas condiciones</span>
                  <select class="form-field__input" [value]="form().change_kind ?? ''" (change)="set('change_kind', $event)">
                    <option value="">Sin cambio</option><option value="fixed">Pasar a fijo</option><option value="variable">Otra oferta variable</option>
                  </select></label>
                <label class="form-field" [class.form-field--disabled]="!form().change_kind"><span class="form-field__label">Desde</span>
                  <input class="form-field__input" type="date" [disabled]="!form().change_kind" [value]="form().change_on ?? ''" (input)="set('change_on', $event)" /></label>
                @if (form().change_kind === 'variable') {
                  <label class="form-field"><span class="form-field__label">Diferencial (%)</span>
                    <input class="form-field__input" inputmode="decimal" [value]="form().change_spread ?? ''" (input)="set('change_spread', $event)" /></label>
                } @else {
                  <label class="form-field" [class.form-field--disabled]="!form().change_kind"><span class="form-field__label">Tipo fijo final (%)</span>
                    <input class="form-field__input" inputmode="decimal" [disabled]="!form().change_kind" [value]="form().change_rate ?? ''" (input)="set('change_rate', $event)" /></label>
                }
                <label class="form-field" [class.form-field--disabled]="!form().change_kind"><span class="form-field__label">Coste del cambio</span>
                  <input class="form-field__input" inputmode="decimal" [disabled]="!form().change_kind" [value]="form().change_cost ?? ''" (input)="set('change_cost', $event)" placeholder="0,00" /></label>
              </div>
              <label class="sim-check"><input type="checkbox" [disabled]="!form().change_kind" [checked]="!!form().keep_bonuses" (change)="toggleBonuses($event)" />
                Mantener las bonificaciones</label>
            </fieldset>
          }

          <div class="sim-actions">
            <button type="submit" class="button button--primary" [disabled]="busy()">{{ busy() ? 'Calculando…' : 'Simular' }}</button>
            <button type="button" class="button button--secondary" (click)="reset()">Restablecer</button>
          </div>
        </form>

        <div class="sim-results" [class.sim-busy]="busy() && result()">
          @if (error(); as message) {
            <p class="alert alert--error" role="alert">{{ message }}</p>
          }
          @if (result(); as scenario) {
            @if (scenario.proposal; as proposal) {
              <div class="loan-grid sim-kpis">
                <div class="loan-tile"><span class="label">Ahorro neto</span>
                  <span class="figure privacy-sensitive" [class.loan-good]="sign(scenario.net_saving) > 0" [class.loan-bad]="sign(scenario.net_saving) < 0">{{ money(scenario.net_saving) }}</span>
                  <span class="hint">Intereses ahorrados menos costes</span></div>
                <div class="loan-tile"><span class="label">Cuota tras el cambio</span>
                  <span class="figure privacy-sensitive">{{ money(proposal.payment_after_change) }}</span>
                  @if (delta(proposal.payment_after_change, scenario.baseline.payment_after_change); as change) {
                    <span class="hint privacy-sensitive" [class.loan-good]="change < 0" [class.loan-bad]="change > 0">{{ signed(change, scenario.currency) }} al mes</span>
                  }</div>
                <div class="loan-tile"><span class="label">Meses ahorrados</span><span class="figure">{{ scenario.months_saved ?? 0 }}</span>
                  <span class="hint">Fin {{ outcome(proposal, 'payoff_date', scenario.currency) }}</span></div>
              </div>
            } @else {
              <p class="muted sim-empty"><relay-icon name="sparkles" />Introduce una amortización o un cambio de condiciones para comparar.</p>
            }

            @if (scenario.prepayment_modes.length) {
              <section class="card">
                <header class="card-header"><h2>Reducir plazo o reducir cuota</h2></header>
                <div class="sim-modes">
                  @for (option of scenario.prepayment_modes; track option.mode) {
                    <div class="loan-tile" [class.sim-best]="option.mode === bestMode()">
                      <span class="label">{{ mode(option.mode) }} @if (option.mode === bestMode()) { <span class="loan-tag" data-tone="success">Más ahorro</span> }</span>
                      <dl class="stack">
                        <div class="loan-row"><dt>Cuota</dt><dd class="privacy-sensitive">{{ money(option.outcome.payment_after_change) }}</dd></div>
                        <div class="loan-row"><dt>Fin</dt><dd>{{ outcome(option.outcome, 'payoff_date', scenario.currency) }}</dd></div>
                        <div class="loan-row"><dt>Meses ahorrados</dt><dd>{{ option.months_saved ?? 0 }}</dd></div>
                        <div class="loan-row"><dt>Intereses por pagar</dt><dd class="privacy-sensitive">{{ money(option.outcome.remaining_interest) }}</dd></div>
                        <div class="loan-row"><dt>Ahorro neto</dt><dd class="privacy-sensitive loan-good">{{ money(option.net_saving) }}</dd></div>
                      </dl>
                    </div>
                  }
                </div>
              </section>
            }

            <section class="card">
              <header class="card-header"><h2>Comparación</h2></header>
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th></th><th></th><th>Actual</th>@if (scenario.proposal) { <th>Escenario</th> }</tr></thead>
                  <tbody>
                    @for (row of rows; track row.key) {
                      <tr><td class="muted" colspan="2">{{ row.label }}</td>
                        <td class="privacy-sensitive">{{ outcome(scenario.baseline, row.key, scenario.currency) }}</td>
                        @if (scenario.proposal; as proposal) { <td class="privacy-sensitive"><strong>{{ outcome(proposal, row.key, scenario.currency) }}</strong></td> }</tr>
                    }
                  </tbody>
                </table>
              </div>
            </section>

            @if (scenario.sensitivity.length) {
              <section class="card">
                <header class="card-header"><h2>Si el Euríbor cambia</h2><span class="muted small">Último valor −1, 0, +1 y +2 puntos</span></header>
                <div class="table-wrap">
                  <table class="table">
                    <thead><tr><th>Euríbor</th><th></th><th>Cuota actual</th><th>Intereses</th>
                      @if (scenario.proposal) { <th>Cuota escenario</th><th>Diferencia de coste</th> }</tr></thead>
                    <tbody>
                      @for (row of scenario.sensitivity; track row.shift) {
                        <tr [class.loan-next]="isZero(row.shift)">
                          <td>{{ row.index_value ? percent(row.index_value) : row.shift }}</td><td></td>
                          <td class="privacy-sensitive">{{ money(row.baseline.payment_after_change) }}</td>
                          <td class="privacy-sensitive">{{ money(row.baseline.remaining_interest) }}</td>
                          @if (scenario.proposal) {
                            <td class="privacy-sensitive">{{ money(row.proposal?.payment_after_change) }}</td>
                            <td class="privacy-sensitive" [class.loan-good]="costDelta(row) < 0" [class.loan-bad]="costDelta(row) > 0">{{ signed(costDelta(row), scenario.currency) }}</td>
                          }
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              </section>
            }
          } @else if (!error()) {
            <p class="skeleton sim-skeleton">&nbsp;</p>
            <p class="skeleton chart-skeleton">&nbsp;</p>
          }
        </div>
      </div>
    </div>
  `,
  styles: `
    .sim { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 16px; align-items: start; }
    @media (max-width: 1100px) { .sim { grid-template-columns: minmax(0, 1fr); } }
    .sim-form { gap: 20px; }
    .sim-check { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-weight: 400; font-size: 14px; }
    .sim-actions { display: flex; gap: 8px; }
    .sim-results { display: flex; flex-direction: column; gap: 16px; transition: opacity 150ms ease; }
    .sim-busy { opacity: 0.55; }
    .sim-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .sim-modes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .sim-modes .stack { gap: 6px; margin-top: 8px; }
    .sim-best { box-shadow: inset 0 0 0 1px var(--color-success); }
    .sim-empty { display: flex; align-items: center; gap: 8px; padding: 16px; border-radius: 8px; background-color: var(--color-container-inset); font-size: 14px; }
    .sim-skeleton { height: 88px; }
    @media (max-width: 640px) { .sim-kpis, .sim-modes { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class LoanSimulator {
  private readonly loans = inject(Loans);
  readonly loan = input.required<LoanDetail>();
  protected readonly form = signal<ScenarioInput>({ prepayment_mode: 'reduce_term', index_shift: '0' });
  protected readonly result = signal<LoanScenario | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly rows = ROWS;
  protected readonly money = loanMoney;
  protected readonly percent = loanPercent;
  protected readonly month = monthLabel;
  protected readonly indexLabel = indexName;

  /** The mode that saves more, when an extra repayment is compared both ways. */
  protected readonly bestMode = computed(() => {
    const modes = this.result()?.prepayment_modes ?? [];
    if (modes.length < 2) return null;
    return [...modes].sort((a, b) => Number(b.net_saving?.amount ?? 0) - Number(a.net_saving?.amount ?? 0))[0].mode;
  });

  constructor() {
    effect(() => {
      const id = this.loan().account.id;
      untracked(() => void this.start(id));
    });
  }

  protected set(field: Field, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLSelectElement).value;
    this.form.update((form) => ({ ...form, [field]: value }));
  }

  protected toggleBonuses(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.form.update((form) => ({ ...form, keep_bonuses: checked }));
  }

  protected reset(): void {
    this.form.set({ prepayment_mode: 'reduce_term', index_shift: '0' });
    void this.start(this.loan().account.id);
  }

  protected async run(): Promise<void> {
    await this.load(this.loan().account.id, scenarioQuery(this.form()));
  }

  protected mode(value: string): string {
    return PREPAYMENT_MODES[value] ?? value;
  }

  protected outcome(result: ScenarioOutcome, key: keyof ScenarioOutcome, currency: string): string {
    const value = result[key];
    if (value === null || value === undefined) return '—';
    if (typeof value === 'string') return shortDate(value);
    return loanAmount(value.amount, currency);
  }

  protected isZero(value: string): boolean {
    return Number(value) === 0;
  }

  protected sign(value: MoneyAmount | null): number {
    return Math.sign(Number(value?.amount ?? 0));
  }

  protected delta(after: MoneyAmount | null, before: MoneyAmount | null): number | null {
    if (!after || !before) return null;
    const change = Number(after.amount) - Number(before.amount);
    return Math.abs(change) < 0.005 ? null : change;
  }

  protected costDelta(row: LoanScenario['sensitivity'][number]): number {
    if (!row.proposal) return 0;
    return Number(row.proposal.total_cost.amount) - Number(row.baseline.total_cost.amount);
  }

  protected signed(value: number, currency: string): string {
    if (!value) return loanAmount(0, currency);
    return `${value > 0 ? '+' : '−'}${loanAmount(Math.abs(value), currency)}`;
  }

  /** First load: the loan as it stands, and the server's defaults (next revision, next instalment) in the form. */
  private async start(id: string): Promise<void> {
    const scenario = await this.load(id, {});
    if (!scenario) return;
    // Only fills what is still empty: anything typed while it loaded stays.
    this.form.update((form) => ({
      ...form,
      prepayment_on: form.prepayment_on || ((scenario.inputs.prepayment_on as string | null) ?? undefined),
      change_on: form.change_on || ((scenario.inputs.change_on as string | null) ?? undefined),
    }));
  }

  private requested = 0;

  private async load(id: string, query: ScenarioInput): Promise<LoanScenario | null> {
    const request = ++this.requested;
    this.busy.set(true);
    this.error.set(null);
    try {
      const scenario = await this.loans.scenario(id, query);
      if (request !== this.requested) return null;
      this.result.set(scenario);
      return scenario;
    } catch (err) {
      if (request === this.requested) this.error.set(errorMessage(err));
      return null;
    } finally {
      if (request === this.requested) this.busy.set(false);
    }
  }
}
