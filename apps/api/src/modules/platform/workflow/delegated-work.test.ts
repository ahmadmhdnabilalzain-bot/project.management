/** What waits for a delegate: never a step whose question is still open. */
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DelegatedWork } from './delegated-work.js';
import { DelegationRepository } from './persistence/delegation-repository.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

type Engine = Pick<WorkflowEngineService, 'get' | 'actingFor'>;

const mayTake = (step: { status: string; awaitingSince: Date | null }) => {
  const engine = {
    get: () => Promise.resolve({ state: { steps: [{ id: 'step', ...step }] } }),
    actingFor: () => Promise.resolve('reviewer'),
  } as unknown as Engine;
  const work = new DelegatedWork(engine, new DelegationRepository(), { now: () => new Date() });
  return work.mayTake(
    null as unknown as TenantTransaction,
    { instanceId: 'instance', stepId: 'step' },
    { userId: 'deputy', organisationId: 'org' },
  );
};

describe('delegated work', () => {
  it('offers an open step, and not one whose question is still unanswered', async () => {
    await expect(mayTake({ status: 'open', awaitingSince: null })).resolves.toBe(true);
    await expect(mayTake({ status: 'open', awaitingSince: new Date() })).resolves.toBe(false);
  });
});
