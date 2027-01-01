/**
 * Whom a delegate may act for, as the engine judges it: the rules that bar a maker, and the
 * outcome that is asked about. The reading of delegations is replaced; the database's own rules are
 * in test/workflow-delegation.integration.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { definition, serial, step } from './domain/fixtures.js';
import type { StepState, WorkflowState } from './domain/state.js';
import type { DelegationRepository } from './persistence/delegation-repository.js';
import { WorkflowEngineService } from './workflow-engine.service.js';

type Options = ConstructorParameters<typeof WorkflowEngineService>[0];

const chain = definition(
  serial(
    step('review', {
      outcomes: ['approved', { outcome: 'rejected', permission: 'submittal:close' }],
      constraints: { actorNot: ['instance.submitter'] },
    }),
  ),
);
const reviewStep = {
  key: 'review',
  candidates: [{ userId: 'reviewer', organisationId: 'org-a' }],
} as unknown as StepState;
const state = {
  templateKey: 'wf',
  templateVersion: 1,
  recordType: 'submittal',
  id: 'instance',
  projectId: 'project',
  cycle: 1,
  factsPublic: {},
  submitterIds: ['maker'],
  steps: [reviewStep],
  decisions: [],
  priorActors: [],
  extraConstraints: [],
} as unknown as WorkflowState;

/** `links` are today's delegations; `mayRecord` says which outcomes the reviewer may still give. */
function engineWith(
  links: readonly { from: string; to: string }[],
  mayRecord: readonly string[] = ['approved', 'rejected'],
): WorkflowEngineService {
  const options = {
    templates: { load: () => Promise.resolve({ definition: chain }) },
    resolver: {
      resolve: (_tx: unknown, asked: { outcomes: readonly (string | { outcome: string })[] }) => {
        const every = asked.outcomes.every((entry) =>
          mayRecord.includes(typeof entry === 'string' ? entry : entry.outcome),
        );
        return Promise.resolve(every ? [{ userId: 'reviewer', organisationId: 'org-a' }] : []);
      },
    },
  } as unknown as Options;
  const engine = new WorkflowEngineService(options);
  Object.assign(engine, {
    delegations: {
      inForce: () => Promise.resolve(links),
    } as unknown as DelegationRepository,
  });
  return engine;
}

const actingFor = (
  engine: WorkflowEngineService,
  userId: string,
  outcome?: 'approved' | 'rejected',
) =>
  engine.actingFor(
    null as unknown as TenantTransaction,
    state,
    reviewStep,
    { userId, organisationId: 'org-a' },
    outcome,
  );

describe('whom a delegate acts for', () => {
  it('is the candidate whose steps reach them', async () => {
    const engine = engineWith([{ from: 'reviewer', to: 'deputy' }]);

    await expect(actingFor(engine, 'deputy')).resolves.toBe('reviewer');
  });

  it('is nobody when the chain passes through a person the rules bar', async () => {
    const engine = engineWith([
      { from: 'reviewer', to: 'maker' },
      { from: 'maker', to: 'deputy' },
    ]);

    await expect(actingFor(engine, 'deputy')).resolves.toBeNull();
  });

  it('is nobody when the candidate may no longer record the outcome asked about', async () => {
    const engine = engineWith([{ from: 'reviewer', to: 'deputy' }], ['approved']);

    await expect(actingFor(engine, 'deputy', 'approved')).resolves.toBe('reviewer');
    await expect(actingFor(engine, 'deputy', 'rejected')).resolves.toBeNull();
  });
});
