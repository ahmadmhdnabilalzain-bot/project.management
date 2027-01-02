/** What waits for a delegate: never a step whose question is still open. */
import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DelegatedWork } from './delegated-work.js';
import type { StepState, WorkflowState } from './domain/state.js';
import { DelegationRepository } from './persistence/delegation-repository.js';
import { StepDecisionService, type StepDecisionDependencies } from './step-decision.service.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

type Engine = Pick<WorkflowEngineService, 'get'>;

const mayTake = (step: { status: string; awaitingSince: Date | null }) => {
  const engine = {
    get: () => Promise.resolve({ state: { steps: [{ id: 'step', ...step }] } }),
  } as unknown as Engine;
  const decisions = { delegateMayRecord: () => Promise.resolve(true) };
  const work = new DelegatedWork(engine, decisions, new DelegationRepository(), {
    now: () => new Date(),
  });
  return work.mayTake(
    null as unknown as TenantTransaction,
    { instanceId: 'instance', stepId: 'step' },
    { userId: 'deputy', organisationId: 'org' },
    {} as Principal,
  );
};

describe('delegated work', () => {
  it('offers an open step, and not one whose question is still unanswered', async () => {
    await expect(mayTake({ status: 'open', awaitingSince: null })).resolves.toBe(true);
    await expect(mayTake({ status: 'open', awaitingSince: new Date() })).resolves.toBe(false);
  });
});

describe('a delegate whom maker-checker keeps off a step', () => {
  it('may record nothing on it, whoever they act for', async () => {
    const decisions = new StepDecisionService({
      engine: { isBarred: () => Promise.resolve(true) },
    } as unknown as StepDecisionDependencies);

    await expect(
      decisions.delegateMayRecord(null as unknown as TenantTransaction, {
        state: {} as WorkflowState,
        step: { key: 'review' } as StepState,
        actor: { userId: 'deputy', organisationId: 'org' },
        principal: {} as Principal,
      }),
    ).resolves.toBe(false);
  });
});
