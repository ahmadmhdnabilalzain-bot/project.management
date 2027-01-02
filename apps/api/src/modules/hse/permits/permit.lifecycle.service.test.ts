/** The notice period is counted when the request is sent, not when the command began to wait. */
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type LifecycleDependencies, PermitLifecycle } from './permit.lifecycle.service.js';

vi.mock('./permit.access.js', async (original) => ({
  ...(await original<object>()),
  may: () => true,
}));

/** A lifting permit of 3 January needs its request on the 2nd at the latest, by Dubai's clock. */
const LAST_SECOND = new Date('2027-01-02T19:59:59Z');
const NEXT_DAY = new Date('2027-01-02T20:00:01Z');

const permit = {
  id: 'permit',
  projectId: 'project',
  ownerOrgId: 'org',
  typeKey: 'lifting',
  status: 'requested',
  rowVersion: 1,
  validFrom: new Date('2027-01-03T04:00:00Z'),
  validTo: new Date('2027-01-03T12:00:00Z'),
};

describe('sending a request that had to wait for the place lock', () => {
  it('is refused when the wait took it past the last day for notice', async () => {
    let now = LAST_SECOND;
    const move = vi.fn();
    const lifecycle = new PermitLifecycle({
      reads: { visible: () => Promise.resolve(permit) },
      clock: { now: () => now },
      repository: {
        lockPlaces: () => {
          now = NEXT_DAY;
          return Promise.resolve();
        },
      },
      evaluation: { require: () => Promise.resolve() },
      transitions: { move },
    } as unknown as LifecycleDependencies);
    const change = {
      caller: { projectId: 'project', principal: { orgId: 'org', userId: 'user' } },
      id: 'permit',
      expectedRowVersion: 1,
    };

    await expect(
      lifecycle.submit(null as unknown as TenantTransaction, change as never, {
        teamInducted: true,
      }),
    ).rejects.toMatchObject({ code: 'PTW_LEAD_TIME_NOT_MET' });
    expect(move).not.toHaveBeenCalled();
  });
});
