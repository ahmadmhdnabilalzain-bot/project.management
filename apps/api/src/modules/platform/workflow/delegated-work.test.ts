/** What waits for a delegate: never a step whose question is still open. */
import type { Principal } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DelegatedWork } from './delegated-work.js';
import type { StepState, WorkflowState } from './domain/state.js';
import { DelegationRepository } from './persistence/delegation-repository.js';
import { StepDecisionService, type StepDecisionDependencies } from './step-decision.service.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

// The delegate's own role is not what these tests are about.
vi.mock('@pm/policy', async (original) => ({
  ...(await original<object>()),
  decide: () => ({ effect: 'allow' }),
}));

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

describe('a delegate of somebody whom maker-checker keeps off a step', () => {
  const recordAs = (barred: readonly string[]) => {
    const template = {
      definition: {
        stages: [
          { step: { key: 'review', permission: 'submittal:approve', outcomes: ['approved'] } },
        ],
      },
    };
    const decisions = new StepDecisionService({
      engine: {
        isBarred: (_tx: unknown, _state: unknown, _step: string, userId: string) =>
          Promise.resolve(barred.includes(userId)),
        actingFor: () => Promise.resolve('sender'),
      },
      modules: { forRecordType: () => ({ policyResource: () => Promise.resolve({}) }) },
      templates: { load: () => Promise.resolve(template) },
    } as unknown as StepDecisionDependencies);
    return decisions.delegateMayRecord(null as unknown as TenantTransaction, {
      state: { submitterIds: [] } as unknown as WorkflowState,
      step: { id: 'step', key: 'review' } as StepState,
      actor: { userId: 'deputy', organisationId: 'org' },
      principal: {} as Principal,
    });
  };

  it('is not offered the step, as the decision would be refused', async () => {
    await expect(recordAs([])).resolves.toBe(true);
    await expect(recordAs(['sender'])).resolves.toBe(false);
  });
});
