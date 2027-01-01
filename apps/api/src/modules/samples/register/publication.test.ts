import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { decisionOf } from './publication.js';

const step = (
  organisationId: string,
  outcome: string,
  codeLetter: string | null,
  minute: number,
) => ({
  organisationId,
  outcome,
  codeLetter,
  decidedAt: new Date(Date.UTC(2027, 0, 1, 10, minute)),
  decidedById: `${organisationId}-user`,
});

/** Only what the function reads of a step. */
const reviews = (...steps: ReturnType<typeof step>[]) =>
  ({
    roundsOf: () => Promise.resolve(new Map([['revision', steps]])),
  }) as unknown as Parameters<typeof decisionOf>[0];

const tx = null as unknown as TenantTransaction;

describe('whose answer the register records', () => {
  it('is the one that gave the revision its outcome, not merely the last', async () => {
    const decision = await decisionOf(
      reviews(
        step('contractor', 'approved', null, 0),
        step('consultant', 'approved_with_comments', 'B', 1),
        step('safety', 'approved', 'A', 2),
      ),
      tx,
      { revisionId: 'revision', outcome: 'approved_with_comments' },
    );

    expect(decision).toMatchObject({ organisationId: 'consultant', letter: 'B' });
  });

  it('is the last of those that agree', async () => {
    const decision = await decisionOf(
      reviews(step('consultant', 'approved', 'A', 1), step('safety', 'approved', 'A', 2)),
      tx,
      { revisionId: 'revision', outcome: 'approved' },
    );

    expect(decision).toMatchObject({ organisationId: 'safety', userId: 'safety-user' });
  });

  it('refuses a revision that no answer approved', async () => {
    await expect(
      decisionOf(reviews(), tx, { revisionId: 'revision', outcome: 'approved' }),
    ).rejects.toThrow('No decision');
  });
});
