import { type EvidenceItem, chunkByDay, cleanFilters, normalizeDay, normalizeDecimal, parseCsvRows, parseEvidenceCsv, parseEvidenceJson } from './bank-evidence';

describe('bank evidence files', () => {
  it('normalizes bank amounts and days without guessing the sign away', () => {
    expect(normalizeDecimal('1.234,56')).toBe('1234.56');
    expect(normalizeDecimal('-1,234.56')).toBe('-1234.56');
    expect(normalizeDecimal('45,10 €')).toBe('45.10');
    expect(normalizeDecimal('12.30-')).toBe('-12.30');
    expect(() => normalizeDecimal('-3', false)).toThrow();
    expect(() => normalizeDecimal('abc')).toThrow();
    expect(normalizeDay('2/11/2026')).toBe('2026-11-02');
    expect(normalizeDay('2026-11-02')).toBe('2026-11-02');
    expect(() => normalizeDay('Nov 2')).toThrow();
  });

  it('reads quoted CSV fields with delimiters, quotes and line breaks', () => {
    expect(parseCsvRows('a;b\n"x;1";"he said ""hi""\nbye"\r\n\n', ';')).toEqual([
      ['a', 'b'],
      ['x;1', 'he said "hi"\nbye'],
    ]);
  });

  it('maps canonical columns, takes the direction from the sign and keeps each original line', () => {
    const csv = 'booked_on;amount;description;balance_after;Oficina\n02/11/2026;-2,40;CAFE CENTRAL;1.197,60;0042\n03/11/2026;1200;NOMINA;2397,60;0042\n';
    const parsed = parseEvidenceCsv(csv);
    expect(parsed.errors).toEqual(['Columnas ignoradas: oficina (se conservan en el original)']);
    expect(parsed.items).toEqual([
      {
        booked_on: '2026-11-02',
        amount: '2.40',
        direction: 'debit',
        description: 'CAFE CENTRAL',
        balance_after: '1197.60',
        raw: { booked_on: '02/11/2026', amount: '-2,40', description: 'CAFE CENTRAL', balance_after: '1.197,60', Oficina: '0042' },
      },
      {
        booked_on: '2026-11-03',
        amount: '1200',
        direction: 'credit',
        description: 'NOMINA',
        balance_after: '2397.60',
        raw: { booked_on: '03/11/2026', amount: '1200', description: 'NOMINA', balance_after: '2397,60', Oficina: '0042' },
      },
    ]);
  });

  it('reports lines it cannot read and requires the date and amount columns', () => {
    expect(parseEvidenceCsv('booked_on,amount,direction\n2026-11-02,5,sideways\n').errors).toEqual([
      'Línea 2: dirección «sideways» desconocida (credit o debit)',
    ]);
    expect(parseEvidenceCsv('date,amount\n2026-11-02,5\n').errors).toEqual(['Faltan las columnas booked_on']);
    expect(parseEvidenceJson('{"items": []}').errors).toHaveLength(1);
    expect(parseEvidenceJson('[{"booked_on":"2026-11-02","amount":"1","direction":"debit"}]').items).toHaveLength(1);
  });

  it('splits large files by booking day so repeated lines travel together', () => {
    const day = (date: string, count: number): EvidenceItem[] =>
      Array.from({ length: count }, () => ({ booked_on: date, amount: '1', direction: 'debit' as const }));
    const chunks = chunkByDay([...day('2026-11-01', 3), ...day('2026-11-02', 2), ...day('2026-11-03', 3)], 5);
    expect(chunks?.map((chunk) => chunk.length)).toEqual([5, 3]);
    expect(chunkByDay(day('2026-11-01', 6), 5)).toBeNull();
  });

  it('sends only meaningful filters, with plain positive amounts', () => {
    expect(cleanFilters({ search: '  cafe ', min_amount: '1,50', direction: '', start_date: '2026-11-01' })).toEqual({
      search: 'cafe',
      min_amount: '1.50',
      start_date: '2026-11-01',
    });
  });
});
