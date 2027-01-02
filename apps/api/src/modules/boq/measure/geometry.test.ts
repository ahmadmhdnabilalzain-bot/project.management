import { describe, expect, it } from 'vitest';
import {
  mmPerPointFromRatio,
  mmPerPointFromTwoPoints,
  measure,
  MeasureRefused,
  totalFor,
  unitOf,
} from './geometry.js';

const p = (x: number, y: number) => ({ x, y });
const square = [p(0, 0), p(100, 0), p(100, 100), p(0, 100)];

describe('the scale of a sheet', () => {
  it('comes from two points and the real distance between them', () => {
    expect(mmPerPointFromTwoPoints(p(10, 10), p(13, 14), 500)).toBe(100);
  });

  it('comes from a printed ratio, a point being 25.4/72 mm of paper', () => {
    expect(mmPerPointFromRatio(100)).toBeCloseTo(35.277_777_8, 6);
  });

  it('is refused for two points at one place', () => {
    expect(() => mmPerPointFromTwoPoints(p(5, 5), p(5, 5), 500)).toThrow(MeasureRefused);
  });
});

describe('a measurement', () => {
  it('adds the legs of a length, in metres', () => {
    expect(
      measure({ kind: 'length', points: [p(0, 0), p(3, 4), p(3, 10)], mmPerPoint: 1000 }),
    ).toEqual({ value: '11.0000', unit: 'm' });
  });

  it('turns a length into a wall area with a height', () => {
    expect(
      measure({ kind: 'length', points: [p(0, 0), p(10, 0)], mmPerPoint: 1000, multiplier: 3.2 }),
    ).toEqual({ value: '32.0000', unit: 'm2' });
  });

  it('gives the area of a polygon in either direction, and a volume with a depth', () => {
    const one = { value: '100.0000', unit: 'm2' };
    expect(measure({ kind: 'area', points: square, mmPerPoint: 100 })).toEqual(one);
    expect(measure({ kind: 'area', points: [...square].reverse(), mmPerPoint: 100 })).toEqual(one);
    expect(measure({ kind: 'area', points: square, mmPerPoint: 100, multiplier: 0.15 })).toEqual({
      value: '15.0000',
      unit: 'm3',
    });
  });

  it('counts points, needing no scale', () => {
    expect(measure({ kind: 'count', points: [p(1, 1), p(1, 1), p(2, 2)] })).toEqual({
      value: '3.0000',
      unit: 'nr',
    });
    expect(measure({ kind: 'count', points: [p(1, 1)], multiplier: 4 })).toEqual({
      value: '4.0000',
      unit: 'nr',
    });
  });

  it.each([
    ['a bow tie', [p(0, 0), p(10, 10), p(10, 0), p(0, 10)]],
    ['an outline that touches itself', [p(0, 0), p(10, 0), p(10, 10), p(5, 0), p(0, 10)]],
    ['a corner doubled back on its edge', [p(0, 0), p(10, 0), p(5, 0), p(5, 5)]],
    ['a corner repeated', [p(0, 0), p(10, 0), p(10, 0), p(0, 10)]],
    ['points on one line', [p(0, 0), p(5, 0), p(10, 0)]],
    ['two points', [p(0, 0), p(5, 0)]],
  ])('refuses %s as an area', (_name, points) => {
    expect(() => measure({ kind: 'area', points, mmPerPoint: 100 })).toThrow(MeasureRefused);
  });

  it('refuses a length of one point, and a length or area without a scale', () => {
    expect(() => measure({ kind: 'length', points: [p(0, 0)], mmPerPoint: 1 })).toThrow(
      MeasureRefused,
    );
    expect(() => measure({ kind: 'area', points: square })).toThrow(MeasureRefused);
  });
});

describe('carrying measurements into an item', () => {
  it.each([
    ['m', 'm'],
    ['LM', 'm'],
    ['rm', 'm'],
    ['م.ط', 'm'],
    ['m2', 'm2'],
    ['m²', 'm2'],
    ['Sq.m', 'm2'],
    ['م٢', 'm2'],
    ['م2', 'm2'],
    ['m3', 'm3'],
    ['cu.m', 'm3'],
    ['nr', 'nr'],
    ['No.', 'nr'],
    ['each', 'nr'],
    ['عدد', 'nr'],
    ['kg', undefined],
    ['sum', undefined],
    ['mm', undefined],
  ])('reads the unit %s as %s', (written, unit) => {
    expect(unitOf(written)).toBe(unit);
  });

  const m2 = (value: string, isDeduction = false) => ({ value, unit: 'm2' as const, isDeduction });

  it('sums, takes deductions off, and stays exact in the fourth decimal', () => {
    expect(totalFor('m²', [m2('0.1000'), m2('0.2000'), m2('0.0001', true)])).toBe('0.2999');
  });

  it('refuses a unit that does not fit the item', () => {
    expect(() => totalFor('m', [m2('1.0000')])).toThrow(MeasureRefused);
    expect(() => totalFor('kg', [m2('1.0000')])).toThrow(MeasureRefused);
  });

  it('refuses a total below nothing, and no measurement at all', () => {
    expect(() => totalFor('m2', [m2('1.0000', true)])).toThrow(MeasureRefused);
    expect(() => totalFor('m2', [])).toThrow(MeasureRefused);
  });
});
