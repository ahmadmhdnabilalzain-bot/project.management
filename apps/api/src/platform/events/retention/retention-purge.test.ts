import { describe, expect, it } from 'vitest';
import { MutableClock, RecordingLogger } from '../testing/relay-fixtures.js';
import { PURGE_INTERVAL_MS, PURGE_RETRY_MS, RetentionPurge } from './retention-purge.js';
import type { RetentionStore } from './retention-store.js';

class FakeRetentionStore implements RetentionStore {
  outboxRows = 0;
  inboxRows = 0;
  calls: string[] = [];
  failWith: Error | undefined;

  private take(rows: number, limit: number): number {
    if (this.failWith !== undefined) {
      throw this.failWith;
    }
    return Math.min(rows, limit);
  }

  purgeOutbox(retentionDays: number, limit: number): Promise<number> {
    this.calls.push(`outbox ${String(retentionDays)}`);
    return Promise.resolve().then(() => {
      const deleted = this.take(this.outboxRows, limit);
      this.outboxRows -= deleted;
      return deleted;
    });
  }

  purgeInbox(limit: number): Promise<number> {
    this.calls.push('inbox');
    return Promise.resolve().then(() => {
      const deleted = this.take(this.inboxRows, limit);
      this.inboxRows -= deleted;
      return deleted;
    });
  }
}

function setup() {
  const store = new FakeRetentionStore();
  const clock = new MutableClock();
  const logger = new RecordingLogger();
  const runs: string[] = [];
  const purge = new RetentionPurge({
    store,
    outboxRetentionDays: 14,
    batchSize: 10,
    clock,
    logger,
    duration: { record: (_value, attributes) => runs.push(attributes['pm.job.outcome']) },
  });
  return { store, clock, logger, runs, purge };
}

describe('RetentionPurge', () => {
  it('runs at once, and then not again for an hour', async () => {
    const { store, clock, purge, runs } = setup();
    await purge.runIfDue();
    await purge.runIfDue();
    clock.advance(PURGE_INTERVAL_MS - 1);
    await purge.runIfDue();
    expect(store.calls).toEqual(['outbox 14', 'inbox']);

    clock.advance(1);
    await purge.runIfDue();
    expect(store.calls).toHaveLength(4);
    expect(runs).toEqual(['succeeded', 'succeeded']);
  });

  it('deletes one batch a call until nothing is left, then reports the total', async () => {
    const { store, purge, logger, runs } = setup();
    store.outboxRows = 25;
    await purge.runIfDue();
    expect(store.outboxRows).toBe(15);
    expect(runs).toEqual([]);

    await purge.runIfDue();
    await purge.runIfDue();

    expect(store.outboxRows).toBe(0);
    expect(runs).toEqual(['succeeded']);
    expect(logger.lines.at(-1)).toContain('"outbox":25');
  });

  it('never rejects: a failure is logged and counted, and tried again in five minutes', async () => {
    const { store, clock, purge, logger, runs } = setup();
    store.failWith = new Error('permission denied');

    await expect(purge.runIfDue()).resolves.toBeUndefined();
    await purge.runIfDue();
    expect(runs).toEqual(['failed']);
    expect(logger.lines.some((line) => line.includes('RETENTION_PURGE_FAILED'))).toBe(true);

    store.failWith = undefined;
    clock.advance(PURGE_RETRY_MS);
    await purge.runIfDue();
    expect(runs).toEqual(['failed', 'succeeded']);
  });
});
