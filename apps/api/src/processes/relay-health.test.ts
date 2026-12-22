import { describe, expect, it } from 'vitest';
import type { TickOutcome } from '../platform/events/relay/relay.js';
import { FAILED_TICK_LIMIT, RelayHealth, STALL_LIMIT_MS } from './relay-health.js';

const published = (claimed: number, marked: number): TickOutcome => ({
  kind: 'published',
  claimed,
  marked,
  full: false,
  transportFailed: marked < claimed,
});

function setup(outcome: TickOutcome = { kind: 'idle' }) {
  const state = { now: 0, outcome, ready: true, stopping: false, broken: false };
  const health = new RelayHealth({
    relay: {
      tick: () =>
        state.broken ? Promise.reject(new Error('denied')) : Promise.resolve(state.outcome),
      isReady: () => state.ready,
    },
    isStopping: () => state.stopping,
    now: () => state.now,
  });
  /** Ticks once a second for `ms`, then says whether the relay check passes. */
  const run = async (ms: number): Promise<boolean> => {
    for (let elapsed = 0; elapsed < ms; elapsed += 1_000) {
      state.now += 1_000;
      // The relay loop catches a failing tick and backs off.
      await health.tick().catch(() => undefined);
    }
    return Promise.all(Object.values(health.probes.checks).map((check) => check())).then(
      () => true,
      () => false,
    );
  };
  return { state, health, run };
}

describe('the health of the relay loop', () => {
  it.each([
    ['an empty outbox', { kind: 'idle' }],
    ['published rows', published(2, 2)],
    ['a high-water pause', { kind: 'paused', reason: 'queue_depth' }],
  ] as const)('stays ready through %s', async (_name, outcome) => {
    await expect(setup(outcome).run(STALL_LIMIT_MS * 2)).resolves.toBe(true);
  });

  it.each([
    ['every batch is dropped for a short lease', { kind: 'lease_too_short', dropped: 3 }],
    ['rows are claimed and none gets through', published(3, 0)],
  ] as const)('turns unready when %s', async (_name, outcome) => {
    await expect(setup(outcome).run(STALL_LIMIT_MS)).resolves.toBe(false);
  });

  it('is not ready before its first successful tick', async () => {
    const { state, run } = setup();
    await expect(run(0)).resolves.toBe(false);

    state.broken = true;
    await expect(run(1_000)).resolves.toBe(false);
  });

  it(`turns unready after ${String(FAILED_TICK_LIMIT)} failed ticks in a row, and recovers`, async () => {
    const { state, run } = setup();
    await run(1_000);
    state.broken = true;
    await expect(run((FAILED_TICK_LIMIT - 1) * 1_000)).resolves.toBe(true);
    await expect(run(1_000)).resolves.toBe(false);

    state.broken = false;
    await expect(run(1_000)).resolves.toBe(true);
  });

  it('turns unready when no tick completes, and recovers with the next one', async () => {
    const { state, run } = setup();
    await run(1_000);
    state.now += STALL_LIMIT_MS;

    await expect(run(0)).resolves.toBe(false);
    await expect(run(1_000)).resolves.toBe(true);
  });

  it('turns unready when the relay reports a broken Valkey policy', async () => {
    const { state, run } = setup();
    state.ready = false;

    await expect(run(1_000)).resolves.toBe(false);
  });

  it('is dead once its loop has stopped without being asked to', () => {
    const { state, health } = setup();
    expect(health.probes.isAlive()).toBe(true);

    health.loopStopped();
    expect(health.probes.isAlive()).toBe(false);

    state.stopping = true;
    expect(health.probes.isAlive()).toBe(true);
  });
});
