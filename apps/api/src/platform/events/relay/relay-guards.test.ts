import { describe, expect, it } from 'vitest';
import { EventError } from '../errors.js';
import { EVENT_METRICS } from '../observability/ports.js';
import { createSubscriptionLookup } from '../subscriptions.js';
import { FakeRelayStore } from '../testing/fake-relay-store.js';
import { InMemoryEventKeys } from '../testing/in-memory-key-port.js';
import {
  GIB,
  HEALTHY,
  MutableClock,
  RecordingLogger,
  RecordingPublisher,
  SETTINGS,
  StubInspector,
  row,
  setup,
} from '../testing/relay-fixtures.js';
import { backoffMs } from './backoff.js';
import { EventRelay, LEASE_MARGIN_MS } from './relay.js';

describe('EventRelay lease', () => {
  it('drops the batch when too little lease is left to publish safely', async () => {
    const { store, publisher, relay } = setup();
    store.add(row(1));
    store.leaseRemainingOverrideMs = SETTINGS.publishTimeoutMs + LEASE_MARGIN_MS - 1;
    const outcome = await relay.tick();
    expect(outcome).toEqual({ kind: 'lease_too_short', dropped: 1 });
    expect(publisher.published).toHaveLength(0);
    expect(store.state(row(1).id)?.claimedBy).toBeNull();
  });

  it('publishes when the remaining lease is exactly the timeout plus the margin', async () => {
    const { store, publisher, relay } = setup();
    store.add(row(1));
    store.leaseRemainingOverrideMs = SETTINGS.publishTimeoutMs + LEASE_MARGIN_MS;
    await relay.tick();
    expect(publisher.published).toHaveLength(1);
  });

  it('lets a second relay claim nothing while the first holds the lease', async () => {
    const { store } = setup();
    store.add(row(1));
    const first = await store.claim('relay-a', 60, 10);
    const second = await store.claim('relay-b', 60, 10);
    expect(first.rows).toHaveLength(1);
    expect(second.rows).toHaveLength(0);
  });

  it('lets another relay take over after the lease expires, and refuses the old holder a mark', async () => {
    const { store, clock } = setup();
    store.add(row(1));
    await store.claim('relay-a', 60, 10);
    clock.advance(61_000);
    const takeover = await store.claim('relay-b', 60, 10);
    expect(takeover.rows).toHaveLength(1);
    expect(await store.markPublished('relay-a', [row(1).id])).toBe(0);
    expect(await store.markPublished('relay-b', [row(1).id])).toBe(1);
  });
});

describe('EventRelay high-water mark', () => {
  it('pauses above 80% memory and does not claim', async () => {
    const { store, inspector, relay, metrics } = setup();
    store.add(row(1));
    inspector.report = { ...HEALTHY, usedMemoryBytes: Math.round(GIB * 0.81) };
    expect(await relay.tick()).toEqual({ kind: 'paused', reason: 'memory' });
    expect(store.state(row(1).id)?.claimCount).toBe(0);
    expect(metrics.read(EVENT_METRICS.relayPaused, { reason: 'memory' })).toBe(1);
  });

  it('pauses when any consumer queue is over the waiting limit', async () => {
    const { store, inspector, relay } = setup();
    store.add(row(1));
    inspector.waiting = { alpha: SETTINGS.queueWaitingLimit + 1 };
    expect(await relay.tick()).toEqual({ kind: 'paused', reason: 'queue_depth' });
  });

  it('stays paused between the resume and pause marks, then resumes below them', async () => {
    const { store, inspector, relay } = setup();
    store.add(row(1));
    inspector.report = { ...HEALTHY, usedMemoryBytes: Math.round(GIB * 0.85) };
    await relay.tick();
    inspector.report = { ...HEALTHY, usedMemoryBytes: Math.round(GIB * 0.77) };
    expect(await relay.tick()).toEqual({ kind: 'paused', reason: 'memory' });
    inspector.report = { ...HEALTHY, usedMemoryBytes: Math.round(GIB * 0.7) };
    expect(await relay.tick()).toMatchObject({ kind: 'published' });
  });

  it('reports the memory ratio as a gauge', async () => {
    const { inspector, relay, metrics } = setup();
    inspector.report = { ...HEALTHY, usedMemoryBytes: GIB / 4 };
    await relay.tick();
    expect(metrics.read(EVENT_METRICS.valkeyMemoryRatio)).toBeCloseTo(0.25);
  });
});

describe('EventRelay Valkey policy', () => {
  const policyCode = async (attempt: Promise<unknown>): Promise<string> => {
    try {
      await attempt;
    } catch (error) {
      return error instanceof EventError ? `${error.code}: ${error.message}` : 'wrong error type';
    }
    return 'no error';
  };

  it('refuses to start unless the eviction policy is noeviction, naming the value found', async () => {
    const { inspector, relay } = setup();
    inspector.report = { ...HEALTHY, maxmemoryPolicy: 'allkeys-lru' };
    const result = await policyCode(relay.start());
    expect(result).toContain('VALKEY_POLICY_INVALID');
    expect(result).toContain('maxmemory-policy');
    expect(result).toContain('allkeys-lru');
  });

  it('refuses to start when maxmemory is zero', async () => {
    const { inspector, relay } = setup();
    inspector.report = { ...HEALTHY, maxmemoryBytes: 0 };
    const result = await policyCode(relay.start());
    expect(result).toContain('VALKEY_POLICY_INVALID');
    expect(result).toContain('maxmemory');
  });

  it('refuses to start without a signing key', async () => {
    const { relay } = setup();
    const noKeys = new EventRelay({
      settings: SETTINGS,
      store: new FakeRelayStore(new MutableClock()),
      publisher: new RecordingPublisher(),
      inspector: new StubInspector(),
      signingKeys: new InMemoryEventKeys(),
      subscriptions: createSubscriptionLookup([]),
      clock: new MutableClock(),
      logger: new RecordingLogger(),
    });
    expect(await policyCode(noKeys.start())).not.toBe('no error');
    await expect(relay.start()).resolves.toBeUndefined();
  });

  it('goes not-ready and stops publishing when a run-time check finds a bad policy', async () => {
    const { store, inspector, relay, clock, publisher } = setup();
    await relay.start();
    store.add(row(1));
    inspector.report = { ...HEALTHY, maxmemoryPolicy: 'volatile-lru' };
    clock.advance(SETTINGS.valkeyPolicyCheckIntervalMs);
    expect(await relay.tick()).toEqual({ kind: 'paused', reason: 'valkey_policy' });
    expect(relay.isReady()).toBe(false);
    expect(publisher.published).toHaveLength(0);
    inspector.report = HEALTHY;
    clock.advance(SETTINGS.valkeyPolicyCheckIntervalMs);
    expect(await relay.tick()).toMatchObject({ kind: 'published' });
    expect(relay.isReady()).toBe(true);
  });
});

describe('backoffMs', () => {
  it('doubles from one second and caps at thirty, with jitter inside the upper half', () => {
    expect(backoffMs(1, () => 0)).toBe(500);
    expect(backoffMs(1, () => 1)).toBe(1_000);
    expect(backoffMs(2, () => 1)).toBe(2_000);
    expect(backoffMs(20, () => 1)).toBe(30_000);
    expect(backoffMs(20, () => 0)).toBe(15_000);
  });
});
