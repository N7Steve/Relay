import { minorUnits } from './format';

describe('minorUnits', () => {
  afterEach(() => vi.restoreAllMocks());

  it('builds the currency formatter once per currency', () => {
    const spy = vi.spyOn(Intl, 'NumberFormat');
    expect(minorUnits('JOD')).toBe(1000);
    expect(minorUnits('JOD')).toBe(1000);
    expect(minorUnits('JOD')).toBe(1000);
    expect(spy.mock.calls.filter(([, options]) => options?.currency === 'JOD').length).toBe(1);
    expect(minorUnits('JPY')).toBe(1);
  });
});
