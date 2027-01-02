/** An accepted overlap counts only if it was accepted after the last change to either permit. */
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { PermitEvaluation } from './permit.evaluation.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';

const CHANGED = new Date('2027-01-02T08:00:00.000Z');
const after = (ms: number) => new Date(CHANGED.getTime() + ms);

const permit = (id: string, typeKey: string) =>
  ({
    id,
    typeKey,
    locationPath: 'site.tower',
    validTo: after(3_600_000),
    renewalRequestedTo: null,
    renewalRequestedAt: null,
  }) as unknown as StoredPermit;

async function accepted(acknowledgedAt: Date, changes: [string, Date][]): Promise<boolean> {
  const repository = {
    overlapping: () => Promise.resolve([permit('other', 'confined_space')]),
    acknowledged: () => Promise.resolve(new Map([['other', acknowledgedAt]])),
    lastChanged: () => Promise.resolve(new Map(changes)),
  } as unknown as PermitRepository;
  const evaluation = new PermitEvaluation(repository, null as never);
  const [conflict] = await evaluation.conflicts(
    null as unknown as TenantTransaction,
    permit('this', 'hot_works'),
    after(1000),
  );
  if (conflict === undefined) throw new Error('The two types must be incompatible.');
  return conflict.acknowledged;
}

describe.each(['this', 'other'])('an overlap, when %s permit changed', (changed) => {
  it('counts when it was accepted later', async () => {
    await expect(accepted(after(1), [[changed, CHANGED]])).resolves.toBe(true);
  });

  it('does not count when it was accepted before, or at the same instant', async () => {
    await expect(accepted(after(-1), [[changed, CHANGED]])).resolves.toBe(false);
    await expect(accepted(CHANGED, [[changed, CHANGED]])).resolves.toBe(false);
  });
});

describe('an overlap of permits that never changed', () => {
  it('counts once accepted', async () => {
    await expect(accepted(CHANGED, [])).resolves.toBe(true);
  });
});
