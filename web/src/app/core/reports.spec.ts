import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { changeLabel } from '../pages/reports';
import { TestBed } from '@angular/core/testing';
import { ReportSpendingTrend, spreadLabels } from '../shared/report-charts';
import { Reports, cumulativePaths, periodDays, periodFor, periodLabel, sankeyLayout, shiftPeriod } from './reports';

describe('report periods', () => {
  const today = new Date(2026, 10, 30);

  it('builds the classic period types', () => {
    expect(periodFor('monthly', today)).toEqual({ type: 'monthly', start: new Date(2026, 10, 1), end: new Date(2026, 10, 30) });
    expect(periodFor('quarterly', today).start).toEqual(new Date(2026, 9, 1));
    expect(periodFor('quarterly', today).end).toEqual(new Date(2026, 11, 31));
    expect(periodFor('ytd', today).start).toEqual(new Date(2026, 0, 1));
    expect(periodFor('last_6_months', today).start).toEqual(new Date(2026, 5, 1));
  });

  it('moves to previous and next periods', () => {
    const march = shiftPeriod(periodFor('monthly', new Date(2026, 3, 10)), -1);
    expect(march.start).toEqual(new Date(2026, 2, 1));
    expect(march.end).toEqual(new Date(2026, 2, 31));
    const quarter = shiftPeriod(periodFor('quarterly', today), -1);
    expect(quarter.start).toEqual(new Date(2026, 6, 1));
    expect(quarter.end).toEqual(new Date(2026, 8, 30));
    const custom = shiftPeriod({ type: 'custom', start: new Date(2026, 10, 1), end: new Date(2026, 10, 10) }, 1);
    expect(custom.start).toEqual(new Date(2026, 10, 11));
    expect(periodDays(custom)).toBe(10);
  });

  it('labels periods in Spanish', () => {
    expect(periodLabel(periodFor('monthly', today))).toBe('noviembre de 2026');
    expect(periodLabel(periodFor('quarterly', today))).toBe('4.º trimestre 2026');
  });

  it('formats percentage changes', () => {
    expect(changeLabel('12.34')).toBe('+12,3 %');
    expect(changeLabel('-5')).toBe('−5 %');
    expect(changeLabel(null)).toBeNull();
  });
});

describe('cash flow report', () => {
  it.each([
    [25, new Date(2026, 11, 2), '2026-11-25', '2026-12-02'],
    [25, new Date(2026, 11, 24), '2026-11-25', '2026-12-24'],
    [25, new Date(2026, 11, 25), '2026-12-25', '2026-12-25'],
    [1, new Date(2026, 11, 2), '2026-12-01', '2026-12-02'],
  ])('requests the month starting on day %i through %s', async (startDay, through, start, end) => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const pending = TestBed.inject(Reports).cashFlow(through, startDay);
    const request = http.expectOne({ method: 'GET', url: `/api/v1/cash_flow?view=sankey&start_date=${start}&end_date=${end}` });
    const period = { start_date: start, end_date: end };
    request.flush({ currency: 'EUR', period, sankey: { income: '100', spending: '25', net_savings: '75', nodes: [], links: [] } });
    expect(await pending).toMatchObject({ period, sankey: { spending: '25' } });
    http.verify();
  });
});

describe('sankeyLayout', () => {
  it('places income left, the hub in the middle and expenses right', () => {
    const node = (name: string, kind: string, value: string) => ({
      id: name, name, kind, value, percentage: '0', category_id: null, color: null,
    });
    const layout = sankeyLayout(
      [node('hub', 'cash_flow', '100'), node('Nómina', 'income', '100'), node('Casa', 'expense', '60'), node('Ahorro', 'surplus', '40')],
      [
        { source: 1, target: 0, value: '100', percentage: '100' },
        { source: 0, target: 2, value: '60', percentage: '60' },
        { source: 0, target: 3, value: '40', percentage: '40' },
      ],
      800,
      300,
      10,
      0,
    );
    const byName = new Map(layout.nodes.map((item) => [item.node.name, item]));
    expect(byName.get('Nómina')!.x).toBe(0);
    expect(byName.get('Casa')!.x).toBe(790);
    expect(byName.get('Casa')!.height).toBeCloseTo(180);
    expect(byName.get('hub')!.height).toBeCloseTo(300);
    expect(layout.links).toHaveLength(3);
  });

  it('returns nothing without a hub', () => {
    expect(sankeyLayout([], [])).toEqual({ nodes: [], links: [] });
  });
});

describe('cumulativePaths', () => {
  it('scales both series on the same maximum', () => {
    const paths = cumulativePaths(
      [{ date: 'a', amount: '50' }, { date: 'b', amount: '100' }],
      [{ date: 'a', amount: '20' }, { date: 'b', amount: '40' }],
      100,
      100,
      0,
    );
    expect(paths.max).toBe(100);
    expect(paths.current).toBe('M0.0,50.0 L100.0,0.0');
    expect(paths.previous).toBe('M0.0,80.0 L100.0,60.0');
    expect(paths.average).toBe('');
  });

  it('draws the 12-month average on the same scale, which can set the maximum', () => {
    const paths = cumulativePaths(
      [{ date: 'a', amount: '50' }, { date: 'b', amount: '100' }],
      [{ date: 'a', amount: '20' }, { date: 'b', amount: '40' }],
      100,
      100,
      0,
      [{ date: 'a', amount: '100' }, { date: 'b', amount: '200' }],
    );
    expect(paths.max).toBe(200);
    expect(paths.current).toBe('M0.0,75.0 L100.0,50.0');
    expect(paths.average).toBe('M0.0,50.0 L100.0,0.0');
  });
});

describe('spreadLabels', () => {
  it('keeps labels apart and inside the box, preserving their order', () => {
    expect(spreadLabels([100, 300], 40, 400)).toEqual([100, 300]);
    expect(spreadLabels([390, 380, 385], 40, 400)).toEqual([380, 300, 340]);
  });
});

describe('ReportSpendingTrend', () => {
  const points = (...amounts: number[]) => amounts.map((amount, i) => ({ date: `2026-03-0${i + 1}`, amount: String(amount) }));

  function render(average?: ReturnType<typeof points> | null) {
    const fixture = TestBed.createComponent(ReportSpendingTrend);
    fixture.componentRef.setInput('current', points(0, 10, 20));
    fixture.componentRef.setInput('previous', points(5, 15, 25));
    fixture.componentRef.setInput('currency', 'EUR');
    if (average !== undefined) fixture.componentRef.setInput('average', average);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('draws the 12-month average as a third line when it comes', () => {
    expect(render().querySelector('.trend-average')).toBeNull();
    expect(render(null).querySelector('.trend-average')).toBeNull();
    const line = render(points(4, 12, 30)).querySelector('.trend-average');
    expect(line?.getAttribute('d')).toMatch(/^M0\.0,/);
  });
});
