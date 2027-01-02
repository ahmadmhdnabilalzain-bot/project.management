/**
 * The sweep lists what ended, then looks again under the lock: a permit renewed or closed in
 * between is left as it is.
 */
import { describe, expect, it, vi } from 'vitest';
import { type ExpiryDependencies, expiryRun } from './permit-expiry.job.js';

const NOW = new Date('2027-03-01T08:00:00Z');
const LISTED = {
  id: 'permit',
  tenant_id: 'tenant',
  project_id: 'project',
  owner_org_id: 'company',
  valid_to: '2027-03-01 07:00:00+00',
};

const ended = { status: 'active', validTo: new Date('2027-03-01T07:00:00Z') };

function sweep(found: object | null) {
  const move = vi.fn().mockResolvedValue(undefined);
  const deps: unknown = {
    database: { withScope: (_: unknown, work: (tx: unknown) => unknown) => work({}) },
    listEnded: vi.fn().mockResolvedValue([LISTED]),
    repository: { find: vi.fn().mockResolvedValue(found) },
    transitions: { move },
    engine: {},
    clock: { now: () => NOW },
    logger: { error: vi.fn() },
  };
  const run = expiryRun(deps as ExpiryDependencies);
  const context: unknown = { signal: new AbortController().signal };
  return { move, run: () => run(context as Parameters<typeof run>[0]) };
}

describe('the expiry sweep, looking again', () => {
  it('writes down a permit that still ended', async () => {
    const { move, run } = sweep({ ...ended, workflowInstanceId: null });
    await expect(run()).resolves.toEqual({ examined: 1, expired: 1, failed: 0 });
    expect(move).toHaveBeenCalledOnce();
  });

  it.each([
    ['was renewed since it was listed', { ...ended, validTo: new Date('2027-03-01T17:00:00Z') }],
    ['was closed since', { ...ended, status: 'closed' }],
    ['was written down by another run', { ...ended, status: 'expired' }],
    ['is gone', null],
  ])('leaves a permit that %s', async (_, found) => {
    const { move, run } = sweep(found);
    await expect(run()).resolves.toEqual({ examined: 1, expired: 0, failed: 0 });
    expect(move).not.toHaveBeenCalled();
  });
});
