import { describe, expect, it } from 'vitest';
import { changeTypeLabel } from './security';

describe('pending changes summary', () => {
  it('uses the classic singular and plural wording', () => {
    expect(changeTypeLabel('expenses', 1)).toBe('1 gasto');
    expect(changeTypeLabel('tags', 3)).toBe('3 etiquetas');
    expect(changeTypeLabel('unknown', 2)).toBe('2 cambios');
  });
});
