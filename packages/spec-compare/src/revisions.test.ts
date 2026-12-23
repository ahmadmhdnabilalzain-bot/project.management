import { describe, expect, it } from 'vitest';
import { compareOffer } from './compare.js';
import { compareRevisions } from './revisions.js';
import type { OfferedValue, Requirement, Specification } from './types.js';

const text = { en: 'a requirement', ar: 'متطلب' };
const requirement = (clause: string): Requirement => ({
  clause,
  text,
  mandatory: true,
  kind: 'at_least',
  value: 10,
  unit: 'h',
});
const specification: Specification = {
  requirements: ['1', '2', '3', '4', '5'].map(requirement),
  vendorList: { makers: [], orEqual: true },
};
const hours = (number: number, page = 1): OfferedValue => ({ number, unit: 'h', page });
const compare = (values: Record<string, OfferedValue>) => compareOffer(specification, { values });

describe('revisions', () => {
  it('says what was resolved, broken, left open and changed', () => {
    const before = compare({ '1': hours(8), '3': hours(10), '4': hours(12), '5': hours(10) });
    const after = compare({ '1': hours(10), '3': hours(9), '4': hours(14), '5': hours(10, 7) });
    expect(compareRevisions(before, after).map((c) => [c.clause, c.change])).toEqual([
      ['1', 'resolved'],
      ['2', 'still_open'],
      ['3', 'new_problem'],
      ['4', 'changed'],
      ['5', 'unchanged'],
    ]);
  });

  it('takes a clause that the earlier comparison did not have', () => {
    const before = compareOffer(
      { ...specification, requirements: [requirement('1')] },
      { values: {} },
    );
    const after = compare({ '1': hours(10), '2': hours(10) });
    expect(compareRevisions(before, after)[1]).toMatchObject({
      before: undefined,
      change: 'changed',
    });
  });
});

describe('a clause that is now for a person to judge', () => {
  it('is_answered_and_never_resolved', () => {
    const judged = { ...specification, requirements: [requirement('1')] };
    const before = compareOffer(judged, { values: {} });
    const after = compareOffer(judged, { values: { '1': { text: 'calculation attached' } } });
    expect(after.clauses[0]?.verdict).toBe('judge');
    expect(compareRevisions(before, after)[0]?.change).toBe('answered');
  });
});
