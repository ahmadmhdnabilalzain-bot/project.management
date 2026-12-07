import { describe, expect, it } from 'vitest';
import { EVENT_METRICS } from '../observability/ports.js';
import { SECRET_MARKER, SETTINGS, row, setup } from '../testing/relay-fixtures.js';

describe('EventRelay publishing', () => {
  it('publishes in seq order even when the store returns rows in another order', async () => {
    const { store, publisher, relay } = setup();
    [3, 1, 2].forEach((seq) => {
      store.add(row(seq));
    });
    const outcome = await relay.tick();
    expect(publisher.published.map((entry) => entry.envelope.aggregateVersion)).toEqual([1, 2, 3]);
    expect(outcome).toMatchObject({ kind: 'published', claimed: 3, marked: 3 });
  });

  it('marks only what Valkey confirmed and leaves nothing published twice', async () => {
    const { store, publisher, relay } = setup();
    store.add(row(1));
    await relay.tick();
    await relay.tick();
    expect(publisher.published).toHaveLength(1);
    expect(store.state(row(1).id)?.publishedAt).not.toBeNull();
  });

  it('signs one envelope per subscribed consumer, with the consumer inside the signed bytes', async () => {
    const { store, publisher, relay } = setup({ consumers: ['alpha', 'beta'] });
    store.add(row(1));
    await relay.tick();
    expect(publisher.published.map((entry) => entry.consumer).sort()).toEqual(['alpha', 'beta']);
    const [first, second] = publisher.published;
    expect(first?.envelope.consumer).toBe(first?.consumer);
    expect(first?.envelope.sig).not.toBe(second?.envelope.sig);
  });

  it('marks a row with no subscriber published and counts it as unsubscribed', async () => {
    const { store, publisher, relay, metrics } = setup({ consumers: [] });
    store.add(row(1));
    await relay.tick();
    expect(publisher.published).toHaveLength(0);
    expect(store.state(row(1).id)?.publishedAt).not.toBeNull();
    expect(metrics.read(EVENT_METRICS.unsubscribedTotal)).toBe(1);
  });

  it('reports a full batch so the loop does not sleep', async () => {
    const { store, relay } = setup({ settings: { batchSize: 2 } });
    [1, 2, 3].forEach((seq) => {
      store.add(row(seq));
    });
    expect(await relay.tick()).toMatchObject({ kind: 'published', full: true });
    expect(await relay.tick()).toMatchObject({ kind: 'published', full: false });
    expect(await relay.tick()).toEqual({ kind: 'idle' });
  });
});

describe('EventRelay transport failure', () => {
  it('stops the batch at the failure so later rows cannot overtake, and releases them', async () => {
    const { store, publisher, relay } = setup();
    [1, 2, 3].forEach((seq) => {
      store.add(row(seq));
    });
    publisher.failOnCall = 2;
    const outcome = await relay.tick();
    expect(publisher.published.map((entry) => entry.envelope.aggregateVersion)).toEqual([1]);
    expect(outcome).toMatchObject({ kind: 'published', marked: 1, transportFailed: true });
    expect(store.state(row(2).id)?.claimedBy).toBeNull();
    expect(store.state(row(3).id)?.claimedBy).toBeNull();
    expect(store.state(row(2).id)?.publishedAt).toBeNull();
  });

  it('refunds the claim count so a Valkey outage never quarantines healthy rows', async () => {
    const { store, publisher, relay } = setup();
    store.add(row(1));
    publisher.failOnCall = 1;
    const ticks = Array.from({ length: SETTINGS.maxClaims * 3 });
    await ticks.reduce<Promise<void>>(async (previous) => {
      await previous;
      await relay.tick();
    }, Promise.resolve());
    expect(store.state(row(1).id)?.claimCount).toBe(0);
    expect(store.state(row(1).id)?.quarantinedAt).toBeNull();
    publisher.failOnCall = undefined;
    await relay.tick();
    expect(store.state(row(1).id)?.publishedAt).not.toBeNull();
  });

  it('treats a publish that never answers as a transport failure', async () => {
    const { store, publisher, relay } = setup({ settings: { publishTimeoutMs: 5 } });
    store.add(row(1));
    publisher.hang = true;
    const outcome = await relay.tick();
    expect(outcome).toMatchObject({ kind: 'published', marked: 0, transportFailed: true });
    expect(store.state(row(1).id)?.claimedBy).toBeNull();
  });

  it('logs no payload content and no error message text', async () => {
    const { store, publisher, relay, logger } = setup();
    store.add(row(1));
    publisher.failOnCall = 1;
    await relay.tick();
    expect(logger.lines.length).toBeGreaterThan(0);
    logger.lines.forEach((line) => {
      expect(line).not.toContain(SECRET_MARKER);
    });
  });
});

describe('EventRelay poison rows', () => {
  it('quarantines a row that cannot be signed after max claims, while healthy rows flow', async () => {
    const { store, publisher, relay, keys, clock, metrics } = setup();
    store.add(row(1));
    keys.failSigning = true;
    await relay.tick();
    keys.failSigning = false;
    store.add(row(2));
    const leaseMs = SETTINGS.leaseSeconds * 1_000 + 1;
    const rounds = Array.from({ length: SETTINGS.maxClaims });
    keys.failSigning = true;
    await rounds.slice(1).reduce<Promise<void>>(async (previous) => {
      await previous;
      clock.advance(leaseMs);
      await relay.tick();
    }, Promise.resolve());
    keys.failSigning = false;
    clock.advance(leaseMs);
    await relay.tick();
    expect(store.state(row(1).id)?.quarantinedAt).not.toBeNull();
    expect(store.state(row(1).id)?.publishedAt).toBeNull();
    expect(store.state(row(2).id)?.publishedAt).not.toBeNull();
    expect(publisher.published.map((entry) => entry.envelope.aggregateVersion)).toEqual([2]);
    expect(metrics.read(EVENT_METRICS.outboxQuarantinedTotal)).toBe(1);
  });

  it('does not claim a quarantined row again', async () => {
    const { store, relay, clock, keys } = setup();
    store.add(row(1));
    keys.failSigning = true;
    const leaseMs = SETTINGS.leaseSeconds * 1_000 + 1;
    await Array.from({ length: SETTINGS.maxClaims + 2 }).reduce<Promise<void>>(async (previous) => {
      await previous;
      await relay.tick();
      clock.advance(leaseMs);
    }, Promise.resolve());
    expect(store.state(row(1).id)?.claimCount).toBe(SETTINGS.maxClaims);
    expect(store.state(row(1).id)?.quarantinedAt).not.toBeNull();
  });

  it('releases a quarantined row on request and resets its claim count', async () => {
    const { store, relay, clock, keys } = setup();
    store.add(row(1));
    keys.failSigning = true;
    const leaseMs = SETTINGS.leaseSeconds * 1_000 + 1;
    await Array.from({ length: SETTINGS.maxClaims + 1 }).reduce<Promise<void>>(async (previous) => {
      await previous;
      await relay.tick();
      clock.advance(leaseMs);
    }, Promise.resolve());
    expect(await store.releaseQuarantine(row(1).id)).toBe(true);
    expect(store.state(row(1).id)?.claimCount).toBe(0);
    expect(await store.releaseQuarantine(row(1).id)).toBe(false);
  });
});
