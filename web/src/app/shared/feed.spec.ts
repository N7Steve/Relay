import { describe, expect, it } from 'vitest';
import { percentChange } from '../core/overview';
import type { AgendaOccurrence, ScheduledPayment } from '../core/planning';
import { upcomingItems } from '../pages/home';
import { panelPosition, searchable } from './category-picker';

describe('category picker', () => {
  it('searches without accents or case', () => {
    expect(searchable('Alimentación')).toBe('alimentacion');
  });

  it('opens below the trigger and stays inside the viewport', () => {
    const viewport = { width: 1000, height: 800 };
    expect(panelPosition({ top: 100, bottom: 120, left: 50, right: 150 }, viewport)).toEqual({ top: 126, left: 50 });
    // Near the bottom it flips above; near the right edge it shifts left.
    const flipped = panelPosition({ top: 700, bottom: 720, left: 900, right: 980 }, viewport);
    expect(flipped.top).toBe(700 - 6 - 360);
    expect(flipped.left).toBe(1000 - 280 - 8);
  });
});

describe('home dashboard', () => {
  it('lists open agenda items in date order with signed amounts', () => {
    const occurrence = (id: string, date: string, status: AgendaOccurrence['status']): AgendaOccurrence => ({
      scheduled_payment_id: id,
      scheduled_date: date,
      occurrence_id: null,
      status,
      amount: '12.5',
      currency: 'EUR',
    });
    const payments = new Map<string, ScheduledPayment>([
      ['rent', { id: 'rent', title: 'Alquiler', payment_type: 'expense', frequency: 'monthly' } as ScheduledPayment],
      ['pay', { id: 'pay', title: 'Nómina', payment_type: 'income', frequency: 'monthly' } as ScheduledPayment],
    ]);
    const items = upcomingItems(
      [occurrence('pay', '2026-12-01', 'scheduled'), occurrence('rent', '2026-11-28', 'pending'), occurrence('rent', '2026-11-20', 'confirmed')],
      payments,
      '2026-11-30',
    );
    expect(items.map((item) => item.title)).toEqual(['Alquiler', 'Nómina']);
    expect(items[0].overdue).toBe(true);
    expect(items[0].amount).toContain('-');
    expect(items[1].amount).toContain('+');
  });

  it('formats percentage changes', () => {
    expect(percentChange('13.6')).toEqual({ text: '+13,6 %', direction: 'up' });
    expect(percentChange('-12.9')?.direction).toBe('down');
    expect(percentChange(null)).toBeNull();
  });
});
