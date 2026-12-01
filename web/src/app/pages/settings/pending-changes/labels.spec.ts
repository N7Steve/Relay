import { describe, expect, it } from 'vitest';
import type { PendingChange, PendingChangeGroup } from '../../../core/settings';
import { changeTypeLabel, detailContext, fieldValue, groupAmount, groupContext, proposalSummary, statesLabel, statusInfo, valueLabel } from './labels';

const group = (changes: Partial<PendingChangeGroup> = {}): PendingChangeGroup => ({
  type: 'expenses',
  action: 'create',
  currency: 'EUR',
  accounts: [],
  names: [],
  count: 1,
  amount: null,
  states: { pending: 1 },
  details: [],
  ...changes,
});

describe('pending changes summary', () => {
  it('uses the classic singular and plural wording', () => {
    expect(changeTypeLabel('expenses', 1)).toBe('1 gasto');
    expect(changeTypeLabel('tags', 3)).toBe('3 etiquetas');
    expect(changeTypeLabel('unknown', 2)).toBe('2 cambios');
  });

  it('adds up each kind of change of a proposal', () => {
    const proposal = { groups: [group({ count: 2 }), group({ count: 1, action: 'update' }), group({ type: 'tags', count: 1 })] } as PendingChange;
    expect(proposalSummary(proposal)).toBe('3 gastos · 1 etiqueta');
  });

  it('describes accounts, names and amounts like classic', () => {
    expect(groupContext(group({ accounts: [{ name: 'Nómina', proposed: false }, { name: null, proposed: false }] }))).toBe('Nómina → Cuenta no disponible');
    expect(groupContext(group({ accounts: [{ name: 'Ahorro', proposed: true }] }))).toBe('Cuenta propuesta: Ahorro');
    expect(groupContext(group({ names: ['a', 'b', 'c', 'd', 'e'] }))).toBe('a, b, c y 2 más');
    expect(groupContext(group())).toBe('—');
    expect(groupAmount(group({ amount: '12.5' }))).toContain('12,50');
    expect(groupAmount(group())).toBe('—');
    expect(statesLabel({ applied: 2, pending: 1 })).toBe('2 aplicadas · 1 sin aplicar');
  });

  it('shows comparison values as the classic helper', () => {
    expect(valueLabel(null)).toBe('—');
    expect(valueLabel(true)).toBe('Sí');
    expect(valueLabel([{ label: 'Comida' }, { label: 'Ocio' }])).toBe('Comida, Ocio');
    expect(valueLabel({ unavailable: true })).toBe('No disponible');
    expect(valueLabel({ proposed: null })).toBe('Propuesto: Resultado de un paso anterior');
    expect(valueLabel({ label: null })).toBe('Cuenta no disponible');
    expect(fieldValue('frequency', 'monthly')).toBe('Mensual');
    expect(fieldValue('amount', '10.00')).toBe('10.00');
    expect(detailContext({ name: null, operation: 'x', state: 'pending', error: null, changes: [], context: ['2026-11-30', { label: 'Nómina' }] })).toBe(
      '2026-11-30 · Nómina',
    );
    expect(statusInfo('pending').label).toBe('Pendiente de aprobación');
    expect(statusInfo('weird').label).toBe('weird');
  });
});
