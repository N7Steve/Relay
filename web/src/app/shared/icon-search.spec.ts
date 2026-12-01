import { describe, expect, it } from 'vitest';
import { searchIcons } from './icon-search';

// A slice of the Lucide library with its real tags.
const TAGS: Record<string, string[]> = {
  car: ['vehicle', 'drive', 'trip', 'journey'],
  'car-front': ['vehicle', 'drive', 'trip', 'journey'],
  'car-taxi-front': ['cab', 'vehicle', 'drive', 'trip', 'journey'],
  card: [],
  'credit-card': ['bank', 'purchase', 'payment', 'cc'],
  scarf: ['clothing'],
  'shopping-cart': ['trolley', 'cart', 'basket', 'e-commerce', 'store', 'purchase', 'products', 'items', 'ingredients'],
  'shopping-basket': ['cart', 'e-commerce', 'store', 'purchase', 'products', 'items', 'ingredients'],
  store: ['shop', 'supermarket', 'stand', 'boutique', 'building'],
  dog: ['animal', 'pet', 'puppy', 'hound', 'canine'],
  cat: ['animal', 'pet', 'kitten', 'feline'],
  'paw-print': ['pets', 'vets', 'veterinarian', 'domesticated', 'cat', 'dog', 'bear'],
  fuel: ['filling-station', 'gas', 'petrol', 'tank'],
  'hand-coins': ['savings', 'banking', 'money', 'finance', 'offers', 'mortgage', 'payment', 'received', 'wage', 'payroll'],
  banknote: ['currency', 'money', 'payment'],
  house: ['home', 'living', 'building', 'residence', 'architecture'],
  'pill-bottle': ['medicine', 'medication', 'prescription', 'drug', 'pharmacy'],
  pill: ['medicine', 'medication', 'drug', 'prescription', 'tablet', 'pharmacy'],
  shapes: ['triangle', 'square', 'circle', 'shape'],
};
const NAMES = Object.keys(TAGS).sort();
const search = (query: string) => searchIcons(NAMES, TAGS, query);

describe('icon library search', () => {
  it('returns every icon for an empty query', () => {
    expect(search('  ')).toEqual(NAMES);
  });

  it('finds icons in Spanish, best match first', () => {
    expect(search('coche').slice(0, 2)).toEqual(['car', 'car-front']);
    expect(search('supermercado')[0]).toBe('shopping-cart');
    expect(search('supermercado')).toEqual(expect.arrayContaining(['shopping-basket', 'store']));
    expect(search('gasolina')[0]).toBe('fuel');
  });

  it('matches pets through names and tags', () => {
    const results = search('mascota');
    expect(results.slice(0, 3)).toEqual(['dog', 'cat', 'paw-print']);
    expect(results).not.toContain('car');
  });

  it('ignores accents and case and expands partial Spanish words', () => {
    expect(search('Nómina')).toEqual(search('nomina'));
    expect(search('nomina')).toContain('hand-coins');
    expect(search('masc')).toEqual(expect.arrayContaining(['dog', 'cat', 'paw-print']));
    expect(search('farma')).toEqual(expect.arrayContaining(['pill', 'pill-bottle']));
  });

  it('keeps short English terms to whole words', () => {
    const results = search('car');
    expect(results[0]).toBe('car');
    expect(results).not.toContain('card');
    expect(results).not.toContain('scarf');
    expect(results).not.toContain('credit-card');
  });

  it('requires every word to match', () => {
    expect(search('coche taxi')).toEqual(['car-taxi-front']);
    expect(search('coche zzz')).toEqual([]);
  });
});
