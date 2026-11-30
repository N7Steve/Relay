import { describe, expect, it } from 'vitest';
import { matchesFilter } from '../imports';
import { type ImportDetail, detectSeparator, guessHeader, nextStep, rowFields, stepsFor, withDetailDefaults } from './api';

const progress = (overrides: Partial<ImportDetail['progress']> = {}): ImportDetail['progress'] => ({
  uploaded: true,
  configured: false,
  cleaned: false,
  publishable: false,
  revertable: false,
  editable: true,
  data_committed: false,
  ...overrides,
});
const csv = { headers: ['Fecha', 'Importe'], sample: [] };

describe('import wizard steps', () => {
  it('resumes at the first step that still needs attention', () => {
    expect(nextStep({ csv, mapping_steps: [], progress: progress() })).toBe('configure');
    expect(nextStep({ csv, mapping_steps: [], progress: progress({ configured: true }) })).toBe('clean');
    expect(nextStep({ csv, mapping_steps: ['Import::CategoryMapping'], progress: progress({ configured: true, cleaned: true }) })).toBe('map');
    expect(nextStep({ csv, mapping_steps: [], progress: progress({ configured: true, cleaned: true, publishable: true }) })).toBe('confirm');
  });

  it('skips the mapping step without mappings and configuration without a CSV', () => {
    expect(stepsFor({ csv, mapping_steps: [] }).map((step) => step.id)).toEqual(['configure', 'clean', 'confirm']);
    expect(stepsFor({ csv: null, mapping_steps: ['x'] }).map((step) => step.id)).toEqual(['clean', 'map', 'confirm']);
  });
});

describe('CSV helpers', () => {
  it('detects the separator outside quotes', () => {
    expect(detectSeparator('fecha;concepto;importe\n1;2;3')).toBe(';');
    expect(detectSeparator('"a;b",c,d')).toBe(',');
  });

  it('guesses columns from Spanish and English headers', () => {
    expect(guessHeader('date', ['Fecha valor', 'Fecha', 'Importe'])).toBe('Fecha');
    expect(guessHeader('date', ['Fecha valor', 'Importe'])).toBe('Fecha valor');
    expect(guessHeader('amount', ['Date', 'Amount'])).toBe('Amount');
    expect(guessHeader('notes', ['Fecha'])).toBeNull();
  });

  it('shows the row fields an import type reads', () => {
    expect(rowFields(['date', 'amount', 'name', 'category_color'])).toEqual(['date', 'amount', 'name']);
    expect(rowFields([])).toEqual(['date', 'name', 'amount', 'currency']);
  });
});

describe('imports list', () => {
  it('groups statuses into filters', () => {
    expect(matchesFilter({ status: 'importing' }, 'pending')).toBe(true);
    expect(matchesFilter({ status: 'revert_failed' }, 'failed')).toBe(true);
    expect(matchesFilter({ status: 'complete' }, 'pending')).toBe(false);
  });

  it('keeps working against a server without the wizard fields', () => {
    const detail = withDetailDefaults({
      id: '1', type: 'TransactionImport', status: 'pending', account_id: null, rows_count: 2, error: null, summary: null,
      created_at: '', updated_at: '', import_session_id: null,
    });
    expect(detail.legacy).toBe(true);
    expect(detail.progress.editable).toBe(true);
    expect(detail.csv).toBeNull();
  });
});
