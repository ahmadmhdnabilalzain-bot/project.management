import { describe, expect, it } from 'vitest';
import { normaliseUnit, unitDimension } from './units.js';

describe('units', () => {
  it.each([
    ['M2', 'm²'],
    ['sq.m', 'm²'],
    ['م٢', 'm²'],
    ['cum', 'm³'],
    ['lm', 'm'],
    ['Nos.', 'nr'],
    ['kg', 'kg'],
  ])('writes %s as %s', (from, to) => {
    expect(normaliseUnit(from)).toBe(to);
  });

  it('says what a drawing can measure in a unit', () => {
    expect([
      unitDimension('m'),
      unitDimension('m²'),
      unitDimension('m³'),
      unitDimension('nr'),
    ]).toEqual(['length', 'area', 'volume', 'count']);
    expect(unitDimension('kg')).toBeUndefined();
  });
});
