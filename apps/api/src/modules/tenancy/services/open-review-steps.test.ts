import { describe, expect, it } from 'vitest';
import type { Database } from '../../../platform/database/database.js';
import type { CompanyPeopleRepository } from '../repositories/company-people.repository.js';
import { OpenReviewSteps } from './open-review-steps.js';

/** A transaction that answers every read with the same holders, and counts the reads awaited. */
function counting(rows: readonly { userId: string }[]) {
  let reads = 0;
  const query = {
    from: () => query,
    where: () => query,
    limit: () => query,
    then: (done: (value: unknown) => unknown) => {
      reads += 1;
      return Promise.resolve(done(rows));
    },
  };
  const tx = { select: () => query, selectDistinct: () => query };
  const database = {
    withScope: (_scope: unknown, work: (within: typeof tx) => Promise<unknown>) => work(tx),
  };
  return { database: database as unknown as Database, reads: () => reads };
}

describe('who alone can act on an open step', () => {
  it('is_read_once_for_each_kind_of_work_however_many_people_hold_steps', async () => {
    const holders = ['a', 'b', 'c'].map((userId) => ({ userId }));
    const { database, reads } = counting(holders);
    const steps = new OpenReviewSteps(database, {} as unknown as CompanyPeopleRepository);

    const alone = await steps.heldAlone('t', 'c', 'p', 'q', ['a', 'b', 'c']);

    expect([...alone]).toEqual(['a', 'b', 'c']);
    expect(reads()).toBe(2);
  });
});
