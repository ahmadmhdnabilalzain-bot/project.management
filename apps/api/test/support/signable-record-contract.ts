import { expect } from 'vitest';
import type { SignableRecord } from '../../src/modules/signatures/ports.js';

/**
 * What every `SignableRecordPort` of a review signature must guarantee. The owner of the record
 * runs this against its port: each change is made to the stored record, and the snapshot the
 * signer is shown has to change with it. Otherwise a person could sign a code while the remarks
 * behind it still change between the challenge and the commit.
 */
export async function expectReviewSnapshotCovers(
  load: () => Promise<SignableRecord>,
  changes: {
    readonly outcomeCode: () => Promise<void> | void;
    readonly reviewerComment: () => Promise<void> | void;
    readonly markupAndStamps: () => Promise<void> | void;
  },
): Promise<void> {
  // Only the bytes count: the row version moves with any edit and would hide a missing field.
  const snapshot = async () => Buffer.from((await load()).snapshot).toString('base64');
  for (const [name, change] of Object.entries(changes)) {
    const before = await snapshot();
    await change();
    expect(await snapshot(), `the signed snapshot does not cover ${name}`).not.toBe(before);
  }
}
