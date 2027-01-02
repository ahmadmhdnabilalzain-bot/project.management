import { describe, expect, it } from 'vitest';
import type { SectionTally } from '../../submittals/submittal.repository.js';
import { progressOf, sectionCounts } from './section-status.js';

const tally = (
  kind: SectionTally['kind'],
  count: number,
  newestId: string,
  newestAt: string,
  specSectionId = 'a',
) => ({ kind, count, newestId, newestAt, specSectionId }) as SectionTally;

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
  it('counts specification submittals apart, and names the newest of them', () => {
    const counts = sectionCounts([
      tally('specification', 2, 'older', '2027-01-01T08:00:00.000001Z'),
      tally('mas', 4, 'sample', '2027-01-03T08:00:00.000000Z'),
      tally('specification', 1, 'newer', '2027-01-01T08:00:00.000002Z'),
      tally('drawing', 1, 'sheet', '2027-01-02T08:00:00.000000Z', 'b'),
    ]);

    expect(counts.get('a')).toEqual({
      submittalCount: 3,
      relatedCount: 4,
      latest: { id: 'newer', at: '2027-01-01T08:00:00.000002Z' },
    });
    expect(counts.get('b')).toEqual({ submittalCount: 0, relatedCount: 1, latest: undefined });
  });
});
