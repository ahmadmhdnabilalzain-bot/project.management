import { describe, expect, it } from 'vitest';
import { afterKey, isEnough, pointAt, withPoint, type Draft } from './draft';

const size = { width: 1000, height: 500 };
const centre = { x: 500, y: 250 };
const draft = (tool: Draft['tool'], points: Draft['points'] = []): Draft => ({
  tool,
  page: 1,
  points,
});
const a = { x: 1, y: 1 };
const b = { x: 2, y: 2 };

describe('an outline being drawn', () => {
  it('turns a place on the page into a point of it, never outside', () => {
    expect(pointAt(size, 0.5, 0.5)).toEqual(centre);
    expect(pointAt(size, -1, 2)).toEqual({ x: 0, y: 500 });
  });

  it.each([
    ['scale', 2],
    ['length', 2],
    ['area', 3],
    ['count', 1],
  ] as const)('is enough for a %s at %i points', (tool, minimum) => {
    const points = Array.from({ length: minimum }, (_, i) => ({ x: i, y: i * i }));
    expect(isEnough(draft(tool, points))).toBe(true);
    expect(isEnough(draft(tool, points.slice(1)))).toBe(false);
  });

  it('keeps two points of a scale', () => {
    expect(withPoint(draft('scale', [a, b]), centre).points).toEqual([a, centre]);
  });

  it('takes a double click as one corner, and two things counted at one place as two', () => {
    expect(withPoint(draft('area', [a]), a).points).toEqual([a]);
    expect(withPoint(draft('count', [a]), a).points).toEqual([a, a]);
  });

  it('is drawn with the keyboard: arrows move, Enter sets, Backspace takes back', () => {
    const keys = { isFar: false, centre, size };
    const moved = afterKey(draft('length'), 'ArrowRight', keys);
    expect(moved?.cursor).toEqual({ x: 502.5, y: 250 });
    const set = moved && afterKey(moved, 'Enter', keys);
    expect(set?.points).toEqual([{ x: 502.5, y: 250 }]);
    expect(set && afterKey(set, 'Backspace', keys)?.points).toEqual([]);
    expect(afterKey(draft('length'), 'ArrowDown', { ...keys, isFar: true })?.cursor?.y).toBe(270);
    expect(afterKey(draft('length'), 'a', keys)).toBeUndefined();
  });
});
