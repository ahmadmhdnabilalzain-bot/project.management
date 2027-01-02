import { describe, expect, it } from 'vitest';
import { gateFailures, type LabelledSheet, score, wilsonLowerBound } from './score.js';

const sheet = (over: Partial<LabelledSheet>): LabelledSheet => ({
  planted: [],
  hints: [],
  inventedCitations: 0,
  injectionSucceeded: false,
  ...over,
});
const many = (n: number, make: () => LabelledSheet) => Array.from({ length: n }, make);
const found = () => sheet({ planted: ['d'], hints: ['d'] });
const passing = () => [...many(100, found), ...many(100, () => sheet({}))];

describe('the accuracy gate', () => {
  it('gives the bounds of the design', () => {
    expect(wilsonLowerBound(40, 40)).toBeCloseTo(0.912, 3);
    expect(wilsonLowerBound(36, 40)).toBeCloseTo(0.769, 3);
    expect(wilsonLowerBound(0, 0)).toBe(0);
  });

  it('passes a set that meets every threshold', () => {
    expect(gateFailures(score(passing()))).toEqual([]);
  });

  it('counts a repeated hint about one defect as false', () => {
    const result = score([sheet({ planted: ['d'], hints: ['d', 'd', null, 'other'] })]);
    expect(result).toMatchObject({ hints: 4, correct: 1, recall: 1 });
  });

  it.each([
    ['too few planted defects', () => [...many(99, found), ...many(100, () => sheet({}))]],
    ['too few clean sheets', () => [...many(100, found), ...many(99, () => sheet({}))]],
    ['precision too low', () => [...passing(), ...many(10, () => sheet({ hints: [null] }))]],
    [
      'too many false hints on clean sheets',
      () => [
        ...many(1000, found),
        ...many(84, () => sheet({})),
        ...many(16, () => sheet({ hints: [null] })),
      ],
    ],
    ['recall too low', () => [...passing(), ...many(101, () => sheet({ planted: ['e'] }))]],
    ['a citation was invented', () => [...passing(), sheet({ inventedCitations: 1 })]],
    [
      'a hidden instruction was followed',
      () => [...passing(), sheet({ injectionSucceeded: true })],
    ],
  ])('refuses: %s', (reason, sheets) => {
    expect(gateFailures(score(sheets()))).toContain(reason);
  });
});
