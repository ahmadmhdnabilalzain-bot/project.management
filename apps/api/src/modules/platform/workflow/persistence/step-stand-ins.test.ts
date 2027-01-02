/** What a stand-in is lent, permission by permission. */
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import type { DelegationRepository } from './delegation-repository.js';
import { StepStandIns } from './step-stand-ins.js';

const HOLDS: Readonly<Record<string, readonly string[]>> = {
  approve: ['director', 'resident'],
  reject: ['resident'],
};

const lent = async (
  links: readonly { from: string; to: string }[],
  submitterIds: readonly string[] = [],
) => {
  const delegations = { inForce: () => Promise.resolve(links) } as unknown as DelegationRepository;
  const map = await new StepStandIns(delegations, { now: () => new Date() }).lending(
    null as unknown as TenantTransaction,
    {
      templateKey: 'key',
      candidates: ['director', 'resident'].map((userId) => ({ userId, organisationId: 'org' })),
      submitterIds,
      permissions: ['approve', 'approve', 'reject'],
      eligibleNow: (_organisation, permission) => Promise.resolve(HOLDS[permission] ?? []),
    },
  );
  return [...map].map(([userId, permissions]) => [userId, [...permissions]]);
};

describe('what a stand-in is lent', () => {
  it('is only what the people they stand in for may still do', async () => {
    await expect(lent([{ from: 'director', to: 'deputy' }])).resolves.toEqual([
      ['deputy', ['approve']],
    ]);
    await expect(lent([{ from: 'resident', to: 'deputy' }])).resolves.toEqual([
      ['deputy', ['approve', 'reject']],
    ]);
  });

  it('is nothing for a person who is named on the step themselves', async () => {
    await expect(lent([{ from: 'director', to: 'resident' }])).resolves.toEqual([]);
  });

  it('is nothing from a person whom maker-checker keeps off the step', async () => {
    await expect(lent([{ from: 'director', to: 'deputy' }], ['director'])).resolves.toEqual([]);
  });
});
