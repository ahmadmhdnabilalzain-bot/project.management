import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { WorkflowHookError } from './hook-error.js';
import { type DueTimer, type DueTimerFinder, TimerSweeper } from './timer-sweeper.js';
import type { WorkflowEngineService } from './workflow-engine.service.js';

const timer: DueTimer = {
  timerId: 'timer-1',
  scope: { tenantId: 'tenant-1', projectId: 'project-1' },
  accessLost: false,
};

/** A sweeper whose try fails with `code`, with the count stored and then unreadable. */
function sweeperAt(
  before: { attempts: number; errorAttempts: number },
  refused = false,
  failure: Error = new TypeError('broken'),
) {
  const attemptState = vi
    .fn()
    .mockResolvedValueOnce({ ...before, parked: false, limitCrossedBy: null })
    .mockRejectedValueOnce(Object.assign(new Error('gone'), { code: '57P01' }));
  const alerts = { failed: vi.fn(), parked: vi.fn(), blocked: vi.fn(), deemedWithheld: vi.fn() };
  const tx = createStub<TenantTransaction>({
    execute: () => Promise.resolve({ rows: [{ timer_id: timer.timerId, xact: '42' }] }),
  });
  const sweeper = new TimerSweeper(
    createStub<DueTimerFinder>({ findDue: () => Promise.resolve([timer]), attemptState }),
    { withScope: (_scope, fn) => fn(tx) },
    createStub<WorkflowEngineService>({
      fireTimer: () => (refused ? Promise.resolve('no_access') : Promise.reject(failure)),
    }),
    alerts,
  );
  return { sweeper, alerts };
}

describe('the alert when the count is stored but cannot be read back', () => {
  it('still says parked for the error that reaches the limit', async () => {
    const { sweeper, alerts } = sweeperAt({ attempts: 7, errorAttempts: 7 });

    await sweeper.sweep(1);

    expect(alerts.parked).toHaveBeenCalledWith(
      expect.objectContaining({ timerId: 'timer-1', attempts: 8, errorCode: 'TypeError' }),
    );
    expect(alerts.failed).not.toHaveBeenCalled();
  });

  it('says failed, with the count of errors, below the limit', async () => {
    const { sweeper, alerts } = sweeperAt({ attempts: 11, errorAttempts: 2 });

    await sweeper.sweep(1);

    expect(alerts.failed).toHaveBeenCalledWith(
      expect.objectContaining({ attempts: 3, errorCode: 'TypeError' }),
    );
    expect(alerts.parked).not.toHaveBeenCalled();
  });

  it('names a failed record hook, also when the module refused with its own code', async () => {
    const site = {
      hook: 'onStepOpened',
      recordType: 'submittal',
      recordId: 'r',
      instanceId: 'i',
      stepId: 's',
    };
    const refusal = new DomainError('CONFLICT', 409, 'The record is frozen.');
    const { sweeper, alerts } = sweeperAt(
      { attempts: 1, errorAttempts: 1 },
      false,
      new WorkflowHookError(site, refusal),
    );

    await sweeper.sweep(1);

    expect(alerts.failed).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'WORKFLOW_HOOK_FAILED' }),
    );
  });

  it('says blocked, never parked, for the eighth refusal', async () => {
    const { sweeper, alerts } = sweeperAt({ attempts: 7, errorAttempts: 0 }, true);

    await sweeper.sweep(1);

    expect(alerts.blocked).toHaveBeenCalledWith(
      expect.objectContaining({ attempts: 8, errorCode: 'NO_ACCESS' }),
    );
    expect(alerts.parked).not.toHaveBeenCalled();
  });
});

describe('the alert when the failure cannot be counted', () => {
  it('still says failed, with no count', async () => {
    const alerts = { failed: vi.fn(), parked: vi.fn(), blocked: vi.fn(), deemedWithheld: vi.fn() };
    const sweeper = new TimerSweeper(
      createStub<DueTimerFinder>({
        findDue: () => Promise.resolve([timer]),
        attemptState: () =>
          Promise.resolve({ attempts: 0, errorAttempts: 0, parked: false, limitCrossedBy: null }),
      }),
      {
        // The fire and then the count both fail, as when the database goes away.
        withScope: () => Promise.reject(Object.assign(new Error('gone'), { code: '57P01' })),
      },
      createStub<WorkflowEngineService>({}),
      alerts,
    );

    const results = await sweeper.sweep(1);

    expect(results).toHaveLength(1);
    expect(alerts.failed).toHaveBeenCalledExactlyOnceWith({
      timerId: 'timer-1',
      tenantId: 'tenant-1',
      projectId: 'project-1',
      attempts: null,
      errorCode: '57P01',
    });
    expect(alerts.parked).not.toHaveBeenCalled();
  });
});
