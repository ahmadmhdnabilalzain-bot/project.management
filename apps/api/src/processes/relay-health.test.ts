import { describe, expect, it } from 'vitest';
import type { TickOutcome } from '../platform/events/relay/relay.js';
import { RelayHealth, STALL_LIMIT_MS } from './relay-health.js';

const published = (claimed: number, marked: number): TickOutcome => ({
  kind: 'published',
  claimed,
  marked,
  full: false,
  transportFailed: marked < claimed,
});

function setup(outcome: TickOutcome = { kind: 'idle' }) {
  const state = { now: 0, outcome, ready: true, stopping: false };
  const health = new RelayHealth({
    relay: { tick: () => Promise.resolve(state.outcome), isReady: () => state.ready },
    isStopping: () => state.stopping,
    now: () => state.now,
  });
  /** Ticks once a second for `ms`, then says whether the relay check passes. */
  const run = async (ms: number): Promise<boolean> => {
    for (let elapsed = 0; elapsed < ms; elapsed += 1_000) {
      state.now += 1_000;
      await health.tick();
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

  it('turns unready when no tick completes, and recovers with the next one', async () => {
    const { state, run } = setup();
    state.now = STALL_LIMIT_MS;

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
