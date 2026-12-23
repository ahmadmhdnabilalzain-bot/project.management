import { describe, expect, it } from 'vitest';
import { EVENT_METRICS } from '../observability/ports.js';
import { GIB, row, setup } from '../testing/relay-fixtures.js';

describe('what a relay records on every tick', () => {
  it.each([
    ['the memory mark', { usedMemoryBytes: GIB * 0.9 }, 'memory'],
    ['a wrong Valkey policy', { maxmemoryPolicy: 'allkeys-lru' }, 'valkey_policy'],
  ])('records the backlog while paused by %s', async (_label, report, reason) => {
    const { store, inspector, metrics, relay, clock } = setup();
    store.add(row(1));
    store.add(row(2));
    clock.advance(2_000);
    inspector.report = { ...inspector.report, ...report };

    await expect(relay.tick()).resolves.toEqual({ kind: 'paused', reason });

    expect(metrics.read(EVENT_METRICS.outboxUnpublishedTotal)).toBe(2);
  });

  it('records the backlog when Valkey does not answer', async () => {
    const { store, inspector, metrics, relay } = setup();
    store.add(row(1));
    inspector.memoryReport = () => Promise.reject(new Error('down'));

    await expect(relay.tick()).rejects.toThrow('down');

    expect(metrics.read(EVENT_METRICS.outboxUnpublishedTotal)).toBe(1);
  });

  it('records job counts per queue and state, and the age of the oldest waiting job', async () => {
    const { stats, metrics, relay, clock } = setup();
    stats.result = {
      alpha: {
        wait: 2,
        active: 0,
        delayed: 0,
        failed: 1,
        oldestWaitingAtMs: clock.now().getTime() - 90_000,
      },
    };

    await relay.tick();

    const count = (state: string) =>
      metrics.read(EVENT_METRICS.queueJobCount, { queue: 'events.alpha', state });
    expect([count('wait'), count('active'), count('delayed'), count('failed')]).toEqual([
      2, 0, 0, 1,
    ]);
    expect(metrics.read(EVENT_METRICS.queueOldestWaitingAgeSeconds, { consumer: 'alpha' })).toBe(
      90,
    );
  });

  it('reads the queues no more often than every five seconds', async () => {
    const { stats, relay, clock } = setup();
    await relay.tick();
    await relay.tick();
    clock.advance(5_000);
    await relay.tick();
    expect(stats.reads).toBe(2);
  });

  it('keeps publishing when the queue counts cannot be read', async () => {
    const { store, stats, publisher, relay, logger } = setup();
    store.add(row(1));
    stats.failWith = new Error('no answer');

    await expect(relay.tick()).resolves.toMatchObject({ kind: 'published' });

    expect(publisher.published).toHaveLength(1);
    expect(logger.lines.some((line) => line.includes('QUEUE_STATS_FAILED'))).toBe(true);
  });

  it('keeps publishing when the purge throws', async () => {
    const { store, purge, publisher, relay } = setup();
    store.add(row(1));
    purge.failWith = new Error('boom');

    await relay.tick();

    expect(publisher.published).toHaveLength(1);
    expect(purge.runs).toBe(1);
  });
});
