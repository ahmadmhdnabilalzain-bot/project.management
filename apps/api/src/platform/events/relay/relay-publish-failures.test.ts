import { describe, expect, it } from 'vitest';
import { SETTINGS, row, setup } from '../testing/relay-fixtures.js';

const LEASE_MS = SETTINGS.leaseSeconds * 1_000 + 1;
const permanentError = (): Error => new TypeError('Do not know how to serialize a BigInt');

async function ticks(count: number, run: () => Promise<unknown>): Promise<void> {
  await Array.from({ length: count }).reduce<Promise<void>>(async (previous) => {
    await previous;
    await run();
  }, Promise.resolve());
}

describe('a permanent publish failure (D5 clarification)', () => {
  it('is not refunded: the claim count rises, and later rows are not blocked', async () => {
    const { store, publisher, relay } = setup();
    store.add(row(1));
    store.add(row(2));
    publisher.failForVersion = 1;
    publisher.failWith = permanentError();

    const outcome = await relay.tick();

    expect(outcome).toMatchObject({ kind: 'published', marked: 1, transportFailed: false });
    expect(store.state(row(1).id)?.claimCount).toBe(1);
    expect(store.state(row(1).id)?.claimedBy).not.toBeNull();
    expect(publisher.published.map((entry) => entry.envelope.aggregateVersion)).toEqual([2]);
    expect(store.state(row(2).id)?.publishedAt).not.toBeNull();
  });

  it('ends in quarantine after max claims while the row behind it is published', async () => {
    const { store, publisher, relay, clock } = setup();
    store.add(row(1));
    store.add(row(2));
    publisher.failForVersion = 1;
    publisher.failWith = permanentError();

    await ticks(SETTINGS.maxClaims + 1, async () => {
      await relay.tick();
      clock.advance(LEASE_MS);
    });

    expect(store.state(row(1).id)?.quarantinedAt).not.toBeNull();
    expect(store.state(row(1).id)?.publishedAt).toBeNull();
    expect(store.state(row(2).id)?.publishedAt).not.toBeNull();
    expect(publisher.published.map((entry) => entry.envelope.aggregateVersion)).toEqual([2]);
  });

  it('logs the class name only, not the message', async () => {
    const { store, publisher, relay, logger } = setup();
    store.add(row(1));
    publisher.failOnCall = 1;
    publisher.failWith = new TypeError('payload says CANARY-LOG');
    await relay.tick();
    expect(logger.lines.join('\n')).toContain('PUBLISH_FAILED_PERMANENT');
    expect(logger.lines.join('\n')).not.toContain('CANARY-LOG');
  });
});

describe('the refund streak guard', () => {
  const guarded = (limit: number) => setup({ settings: { maxRefundedFailures: limit } });

  it('refunds up to the limit, then counts one claim per failure until quarantine', async () => {
    const limit = 4;
    const { store, publisher, relay } = guarded(limit);
    store.add(row(1));
    store.add(row(2));
    publisher.failOnCall = 1;

    await ticks(limit, () => relay.tick());
    expect(store.state(row(1).id)?.claimCount).toBe(0);

    await ticks(SETTINGS.maxClaims, () => relay.tick());
    expect(store.state(row(1).id)?.claimCount).toBe(SETTINGS.maxClaims);

    publisher.failOnCall = undefined;
    await relay.tick();
    expect(store.state(row(1).id)?.quarantinedAt).not.toBeNull();
    expect(store.state(row(2).id)?.publishedAt).not.toBeNull();
  });

  it('resets when the row finally publishes, so a later outage starts a fresh streak', async () => {
    const limit = 3;
    const { store, publisher, relay } = guarded(limit);
    store.add(row(1));
    publisher.failOnCall = 1;
    await ticks(limit - 1, () => relay.tick());
    publisher.failOnCall = undefined;
    await relay.tick();
    expect(store.state(row(1).id)?.publishedAt).not.toBeNull();

    store.add(row(2));
    publisher.failOnCall = 1;
    await ticks(limit, () => relay.tick());
    expect(store.state(row(2).id)?.claimCount).toBe(0);
  });

  it('keeps separate streaks for different head rows', async () => {
    const limit = 2;
    const { store, publisher, relay } = guarded(limit);
    store.add(row(1));
    publisher.failOnCall = 1;
    await relay.tick();
    store.add(row(0));
    await ticks(limit, () => relay.tick());
    expect(store.state(row(0).id)?.claimCount).toBe(0);
  });
});
