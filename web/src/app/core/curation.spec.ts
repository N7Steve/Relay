import { describe, expect, it } from 'vitest';
import { changeValue, consolidationHeadline, draftArguments, emptyDraft, parseConcepts } from './curation';

describe('parseConcepts', () => {
  it('takes one concept per line, trimmed, without blanks, one-letter noise or repeats ignoring case', () => {
    expect(parseConcepts(' LIQ. PROPIA CTA. \n\nsuno\nSUNO\nx\nPAYPAL  *EU')).toEqual(['LIQ. PROPIA CTA.', 'suno', 'PAYPAL *EU']);
  });
});

describe('draftArguments', () => {
  it('sends trimmed texts and parsed concepts, leaving the scope to the caller', () => {
    const draft = { ...emptyDraft('account-1'), title: ' Suno ', body: ' Fees join the subscription ', concepts: 'SUNO\nsuno' };
    expect(draftArguments(draft)).toEqual({
      title: 'Suno',
      body: 'Fees join the subscription',
      examples: '',
      concepts: ['SUNO'],
      topic: 'other',
      status: 'validated',
    });
  });
});

describe('consolidationHeadline', () => {
  const point = { as_of: '2026-11-30' } as never;

  const state = { balanced: true, recalculating: false };

  it('distinguishes never consolidated, current, unbalanced, affected and partial consolidations', () => {
    expect(consolidationHeadline(null).tone).toBe('none');
    expect(consolidationHeadline({ consolidated_through: null, latest_status: null, balanced: null, recalculating: false, data: [] }).tone).toBe('none');
    expect(consolidationHeadline({ ...state, consolidated_through: '2026-11-30', latest_status: 'current', data: [point] })).toEqual({
      tone: 'ok',
      label: 'Consolidada hasta el 30 de noviembre de 2026',
    });
    const drifted = { consolidated_through: '2026-11-30', latest_status: 'current' as const, balanced: false, data: [point] };
    expect(consolidationHeadline({ ...drifted, recalculating: false }).label).toContain('el saldo no cuadra');
    expect(consolidationHeadline({ ...drifted, recalculating: true }).tone).toBe('ok');
    expect(consolidationHeadline({ ...state, consolidated_through: null, latest_status: 'affected', data: [point] }).label).toContain('afectada');
    expect(consolidationHeadline({ ...state, consolidated_through: null, latest_status: 'partial', data: [point] }).label).toContain('parcial');
  });
});

describe('changeValue', () => {
  it('names references, lists and empty values', () => {
    expect(changeValue('category_id', { id: 'c1', name: 'Suscripciones' })).toBe('Suscripciones');
    expect(changeValue('category_id', { id: 'c1', name: null })).toBe('Elemento eliminado');
    expect(changeValue('tag_ids', [{ id: 't1', name: 'Viajes' }, { id: 't2', name: 'Trabajo' }])).toBe('Viajes, Trabajo');
    expect(changeValue('tag_ids', [])).toBe('—');
    expect(changeValue('excluded', true)).toBe('Sí');
    expect(changeValue('name', null)).toBe('—');
    expect(changeValue('amount', '12.5')).toBe('12.5');
  });
});
