import { describe, expect, it, vi } from 'vitest';
import { type Cursor, type EndedPermit, expiryRun } from './permit-expiry.job.js';

const ended = (number: number): EndedPermit => ({
  id: `permit-${String(number)}`,
  tenant_id: 'tenant',
  project_id: 'project',
  owner_org_id: 'company',
  valid_to: `2026-01-0${String(number)} 00:00:00+00`,
});

interface Kept {
  value: string | undefined;
}

const ALL = [ended(1), ended(2), ended(3)];

/** A sweep in which every permit fails, cut off after `allowed` of them. */
async function sweep(kept: Kept, allowed: number): Promise<string[]> {
  const looked: string[] = [];
  let tried = 0;
  const stop = new AbortController();
  const run = expiryRun({
    database: {
      withScope: () => {
        tried += 1;
        if (tried === allowed) stop.abort();
        return Promise.reject(new Error('slow'));
      },
    },
    listEnded: (_now: Date, limit: number, after?: Cursor) =>
      Promise.resolve(
        ALL.filter((one) => after === undefined || one.valid_to > after.valid_to).slice(0, limit),
      ),
    clock: { now: () => new Date('2026-02-01T00:00:00Z') },
    logger: { error: (fields: { permitId: string }) => looked.push(fields.permitId) },
    batch: 2,
  } as never);
  await run({
    signal: stop.signal,
    state: {
      read: () => Promise.resolve(kept.value),
      write: (value: string | undefined) => {
        kept.value = value;
        return Promise.resolve();
      },
    },
  });
  return looked;
}

describe('a sweep that is cut off', () => {
  it('goes on after the last permit it tried, and starts over when a pass is complete', async () => {
    const kept: Kept = { value: undefined };
    expect(await sweep(kept, 2)).toEqual(['permit-1', 'permit-2']);
    expect(await sweep(kept, 10)).toEqual(['permit-3']);
    expect(kept.value).toBeUndefined();
  });
});

describe('a permit a consultant stopped after it was listed', () => {
  it('is left as it is', async () => {
    const move = vi.fn();
    const run = expiryRun({
      database: { withScope: (_scope: unknown, work: (tx: unknown) => unknown) => work({}) },
      listEnded: () => Promise.resolve([ended(1)]),
      repository: {
        find: () =>
          Promise.resolve({
            status: 'suspended',
            stopStands: true,
            validTo: new Date('2026-01-01T00:00:00Z'),
            workflowInstanceId: null,
          }),
      },
      transitions: { move },
      clock: { now: () => new Date('2026-02-01T00:00:00Z') },
      logger: { error: vi.fn() },
    } as never);
    const counts = await run({
      signal: new AbortController().signal,
      state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
    });
    expect(counts).toEqual({ examined: 1, expired: 0, failed: 0 });
    expect(move).not.toHaveBeenCalled();
  });
});
