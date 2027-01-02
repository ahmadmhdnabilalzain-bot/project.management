/**
 * Every step that puts work on, or back on, asks the clock after it has its turn at the place lock:
 * what it judges and what it records count from then, not from when it began to wait.
 */
import { PTW_TYPES } from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type LifecycleDependencies, PermitLifecycle } from './permit.lifecycle.service.js';
import { PermitRenewal, type RenewalDependencies } from './permit.renewal.service.js';
import { PermitWorkflow, type WorkflowDependencies } from './permit.workflow.js';

vi.mock('./permit.access.js', async (original) => ({
  ...(await original<object>()),
  may: () => true,
}));
vi.mock('./domain/lifecycle.js', async (original) => ({
  ...(await original<object>()),
  mayLift: () => true,
}));

const ASKED = new Date('2027-01-02T08:00:00Z');
const TURN = new Date('2027-01-02T08:00:09Z');
const END = new Date('2027-01-02T09:00:00Z');
const tx = null as unknown as TenantTransaction;
const principal = { orgId: 'org', userId: 'holder' };
const change = { caller: { projectId: 'project', principal }, id: 'permit', expectedRowVersion: 1 };

/** A permit of one period, which is due for renewal at `ASKED`. */
const permit = (status: string) => ({
  id: 'permit',
  tenantId: 'tenant',
  projectId: 'project',
  ownerOrgId: 'org',
  typeKey: 'hot_works',
  status,
  rowVersion: 1,
  validFrom: new Date('2027-01-01T10:00:00Z'),
  validTo: END,
  issuerUserId: 'issuer',
  authoriserUserId: 'authoriser',
  createdBy: 'asker',
  holderUserId: 'somebody',
  suspendedBy: 'stopper',
  suspendedOrgId: 'org',
  renewalRequestedBy: 'asker',
  renewalRequestedTo: new Date('2027-01-02T17:00:00Z'),
});

/** The dependencies of a step, whose place lock is held until `turn`. */
function waiting(status: string, turn: Date = TURN) {
  let now = ASKED;
  const judged = vi.fn();
  const move = vi.fn();
  const addRenewal = vi.fn();
  const deps = {
    reads: { visible: () => Promise.resolve(permit(status)) },
    clock: { now: () => now },
    repository: {
      find: () => Promise.resolve(permit(status)),
      lockPlaces: () => {
        now = turn;
        return Promise.resolve();
      },
      appointments: () => Promise.resolve([]),
      statusBeforeStop: () => Promise.resolve('active'),
      renewals: () => Promise.resolve([]),
      addRenewal,
    },
    // As the real one does, and as it did before: the checks take the lock at the latest.
    evaluation: {
      require: async (_tx: unknown, _permit: unknown, _phase: unknown, at: Date) => {
        await deps.repository.lockPlaces();
        judged(at);
      },
    },
    transitions: { move },
  };
  return { deps, judged, move, addRenewal };
}

const decided = {
  cause: { kind: 'person', userId: 'issuer' },
  step: { key: 'issue', outcome: 'approved' },
  record: { id: 'permit' },
  decisions: [],
};

const steps = [
  {
    name: 'accepting',
    status: PTW_TYPES.hot_works.twoRole ? 'authorised' : 'issued',
    run: (deps: unknown) =>
      new PermitLifecycle(deps as LifecycleDependencies).accept(tx, change as never),
  },
  {
    name: 'lifting a stop',
    status: 'suspended',
    run: (deps: unknown) =>
      new PermitLifecycle(deps as LifecycleDependencies).lift(tx, change as never),
  },
  {
    name: 'approving a renewal',
    status: 'active',
    run: (deps: unknown) =>
      new PermitRenewal(deps as RenewalDependencies).approve(tx, change as never, {
        validTo: '2027-01-02T17:00:00Z',
        conditionsConfirmed: true,
      }),
  },
  {
    name: 'issuing',
    status: 'pending_checks',
    run: (deps: unknown) =>
      new PermitWorkflow(deps as WorkflowDependencies).onStepDecided(tx, decided as never),
  },
];

describe.each(steps)('$name after a wait for the place lock', ({ status, run }) => {
  it('judges and records at the time of its turn', async () => {
    const { deps, judged, move } = waiting(status);
    await run(deps);
    expect(judged).toHaveBeenCalledWith(TURN);
    expect(move).toHaveBeenCalledWith(tx, expect.anything(), expect.objectContaining({ at: TURN }));
  });

  it('is refused when the permit ended while it waited', async () => {
    const { deps, move } = waiting(status, new Date(END.getTime() + 1000));
    await expect(run(deps)).rejects.toMatchObject({ code: 'PTW_PAST_VALIDITY' });
    expect(move).not.toHaveBeenCalled();
  });
});
