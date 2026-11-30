import { Component, inject, signal } from '@angular/core';
import { errorMessage } from '../core/api';
import { classicUrl } from '../core/classic';
import { shortDate } from '../core/format';
import { type ImportItem, Phase3, type Rule, type RuleCondition } from '../core/phase3';
import { Transactions } from '../core/transactions';
import { Icon } from '../shared/icon';

const FIELDS: Record<string, string> = {
  transaction_name: 'descripción',
  transaction_amount: 'importe',
  transaction_merchant: 'comercio',
  transaction_category: 'categoría',
  transaction_account: 'cuenta',
  transaction_details: 'detalles',
  transaction_notes: 'notas',
  transaction_type: 'tipo',
};
const OPERATORS: Record<string, string> = {
  like: 'contiene',
  '=': 'es',
  '>': 'mayor que',
  '>=': 'mayor o igual que',
  '<': 'menor que',
  '<=': 'menor o igual que',
  is_null: 'está vacío',
  and: 'y',
  or: 'o',
};
const ACTIONS: Record<string, string> = {
  set_transaction_category: 'Categoría',
  set_transaction_tags: 'Etiquetas',
  set_transaction_merchant: 'Comercio',
  set_transaction_name: 'Descripción',
  exclude_transaction: 'Excluir',
  auto_detect_merchants: 'Detectar comercio',
};

/** Human summary of a rule condition tree. */
export function describeCondition(condition: RuleCondition): string {
  if (condition.sub_conditions.length) {
    const joiner = ` ${OPERATORS[condition.operator] ?? condition.operator} `;
    return condition.sub_conditions.map((sub) => describeCondition(sub)).join(joiner);
  }
  const field = FIELDS[condition.condition_type] ?? condition.condition_type.replace(/_/g, ' ');
  const operator = OPERATORS[condition.operator] ?? condition.operator;
  return condition.operator === 'is_null' ? `${field} ${operator}` : `${field} ${operator} «${condition.value ?? ''}»`;
}

@Component({
  selector: 'relay-rules',
  imports: [Icon],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">Categorización automática</p>
        <h1>Reglas</h1>
      </div>
      <a class="button button--secondary" [href]="classic">Crear o editar reglas <relay-icon name="external" /></a>
    </header>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    <section class="card card--flush">
      @for (rule of rules(); track rule.id) {
        <div class="rule-row">
          <div class="tx-main">
            <strong>{{ rule.name || 'Regla sin nombre' }}</strong>
            <small>Si {{ conditions(rule) }}</small>
            <small>Entonces {{ actions(rule) }}</small>
          </div>
          <span class="status" [attr.data-status]="rule.active ? 'confirmed' : ''">{{ rule.active ? 'Activa' : 'Inactiva' }}</span>
        </div>
      } @empty {
        @if (rules() === null) {
          @for (row of [1, 2, 3]; track row) {
            <p class="skeleton skeleton-row">&nbsp;</p>
          }
        } @else {
          <p class="empty-list muted">No tienes reglas.</p>
        }
      }
    </section>
  `,
})
export class RulesPage {
  private readonly phase3 = inject(Phase3);
  private readonly tx = inject(Transactions);
  protected readonly rules = signal<Rule[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly classic = classicUrl('/rules');

  constructor() {
    void this.tx.loadReferences().catch(() => undefined);
    void this.load();
  }

  protected conditions(rule: Rule): string {
    return rule.conditions.map((condition) => describeCondition(condition)).join(' y ') || 'cualquier transacción';
  }

  protected actions(rule: Rule): string {
    return rule.actions
      .map((action) => {
        const label = ACTIONS[action.action_type] ?? action.action_type.replace(/_/g, ' ');
        const category = this.tx.categories().find((item) => item.id === action.value)?.name;
        const tag = this.tx.tags().find((item) => item.id === action.value)?.name;
        const value = category ?? tag ?? action.value;
        return value ? `${label}: ${value}` : label;
      })
      .join(', ');
  }

  private async load(): Promise<void> {
    try {
      this.rules.set(await this.phase3.rules());
    } catch (err) {
      this.error.set(errorMessage(err));
      this.rules.set([]);
    }
  }
}

const IMPORT_STATUS: Record<string, string> = {
  pending: 'Pendiente',
  importing: 'Importando',
  complete: 'Completada',
  failed: 'Fallida',
  reverting: 'Revirtiendo',
  revert_failed: 'Error al revertir',
};
const IMPORT_TYPES: Record<string, string> = {
  TransactionImport: 'Transacciones',
  TradeImport: 'Operaciones',
  AccountImport: 'Cuentas',
  MintImport: 'Mint',
  QifImport: 'QIF',
  CategoryImport: 'Categorías',
  RuleImport: 'Reglas',
};

@Component({
  selector: 'relay-imports',
  imports: [Icon],
  template: `
    <header class="page-header">
      <div>
        <p class="eyebrow">CSV, QIF y copias de seguridad</p>
        <h1>Importaciones</h1>
      </div>
      <a class="button button--primary" [href]="classicNew">Nueva importación <relay-icon name="external" /></a>
    </header>

    @if (error(); as message) {
      <p class="alert alert--error" role="alert">{{ message }}</p>
    }

    <section class="card card--flush">
      @for (item of imports(); track item.id) {
        <a class="tx-row" [href]="classicImport(item.id)">
          <span class="tx-icon" aria-hidden="true"><relay-icon name="transactions" /></span>
          <span class="tx-main">
            <strong>{{ type(item.type) }}</strong>
            <small>{{ date(item.created_at.slice(0, 10)) }}{{ item.rows_count ? ' · ' + item.rows_count + ' filas' : '' }}{{ item.error ? ' · ' + item.error : '' }}</small>
          </span>
          <span class="status" [attr.data-status]="item.status === 'complete' ? 'confirmed' : item.status === 'failed' ? 'rejected' : 'pending'">
            {{ status(item.status) }}
          </span>
        </a>
      } @empty {
        @if (imports() === null) {
          @for (row of [1, 2, 3]; track row) {
            <p class="skeleton skeleton-row">&nbsp;</p>
          }
        } @else {
          <p class="empty-list muted">No hay importaciones.</p>
        }
      }
    </section>
  `,
})
export class ImportsPage {
  private readonly phase3 = inject(Phase3);
  protected readonly imports = signal<ImportItem[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly classicNew = classicUrl('/imports/new');
  protected readonly date = shortDate;

  constructor() {
    void this.load();
  }

  protected classicImport(id: string): string {
    return classicUrl(`/imports/${id}`);
  }

  protected status(value: string): string {
    return IMPORT_STATUS[value] ?? value;
  }

  protected type(value: string): string {
    return IMPORT_TYPES[value] ?? value.replace(/Import$/, '');
  }

  private async load(): Promise<void> {
    try {
      this.imports.set(await this.phase3.imports());
    } catch (err) {
      this.error.set(errorMessage(err));
      this.imports.set([]);
    }
  }
}
