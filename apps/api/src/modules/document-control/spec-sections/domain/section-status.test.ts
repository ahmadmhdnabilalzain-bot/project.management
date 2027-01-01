import { describe, expect, it } from 'vitest';
import type { Submittal } from '../../submittals/submittal.model.js';
import { progressOf, sectionCounts } from './section-status.js';

const submittal = (
  kind: Submittal['kind'],
  state: Submittal['state'],
  specSectionId = 'a',
): Submittal => ({ id: `${kind}-${state}`, kind, state, specSectionId }) as Submittal;

describe('progressOf', () => {
  it('reads every state of a submittal, and none at all', () => {
    expect(progressOf(undefined)).toBe('not_submitted');
    expect(progressOf('submitted')).toBe('in_review');
    expect(progressOf('in_review')).toBe('in_review');
    expect(progressOf('returned')).toBe('returned');
    expect(progressOf('withdrawn')).toBe('withdrawn');
  });
});

describe('sectionCounts', () => {
  it('counts specification submittals apart, and takes the newest as the status', () => {
    const newestFirst = [
      submittal('mas', 'approved'),
      submittal('specification', 'returned'),
      submittal('specification', 'approved'),
      submittal('drawing', 'draft', 'b'),
    ];
    const counts = sectionCounts(newestFirst);
    expect(counts.get('a')).toEqual({
      submittalCount: 2,
      relatedCount: 1,
      latest: newestFirst[1],
    });
    expect(counts.get('b')).toEqual({ submittalCount: 0, relatedCount: 1, latest: undefined });
  });
});
