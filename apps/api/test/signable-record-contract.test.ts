import { describe, expect, it } from 'vitest';
import type { SignableRecord } from '../src/modules/signatures/ports.js';
import { expectReviewSnapshotCovers } from './support/signable-record-contract.js';

/** A record whose snapshot holds the fields named in `covered`. */
function fakeRecord(covered: readonly string[]) {
  const stored: Record<string, number> = { outcomeCode: 0, reviewerComment: 0, markupAndStamps: 0 };
  let rowVersion = 1;
  const edit = (field: string) => () => {
    stored[field] = (stored[field] ?? 0) + 1;
    rowVersion += 1;
  };
  return {
    load: () =>
      Promise.resolve({
        rowVersion,
        snapshot: new TextEncoder().encode(JSON.stringify(covered.map((field) => stored[field]))),
      } as SignableRecord),
    changes: {
      outcomeCode: edit('outcomeCode'),
      reviewerComment: edit('reviewerComment'),
      markupAndStamps: edit('markupAndStamps'),
    },
  };
}

describe('the review snapshot check', () => {
  const all = ['outcomeCode', 'reviewerComment', 'markupAndStamps'];

  it('passes a snapshot that covers the code, the comment and the markup and stamps', async () => {
    const { load, changes } = fakeRecord(all);
    await expect(expectReviewSnapshotCovers(load, changes)).resolves.toBeUndefined();
  });

  it.each(all)(
    'fails a snapshot that leaves out %s, whatever the row version does',
    async (left) => {
      const { load, changes } = fakeRecord(all.filter((field) => field !== left));
      await expect(expectReviewSnapshotCovers(load, changes)).rejects.toThrow(
        `does not cover ${left}`,
      );
    },
  );
});
