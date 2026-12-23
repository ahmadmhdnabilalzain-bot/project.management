import { describe, expect, it } from 'vitest';
import { watchAnchorStore } from './anchor-readiness.js';
import { AuditAnchorBucketNotLockedError, type AuditAnchorStore } from './audit-anchor-store.js';

const logger = () => {
  const codes: unknown[] = [];
  const write = (fields: Readonly<Record<string, unknown>>): void => {
    codes.push(fields['code']);
  };
  return { codes, info: write, warn: write, error: write };
};

const store = (locked: () => boolean): AuditAnchorStore => ({
  put: () => Promise.resolve('written'),
  read: () => Promise.resolve({ anchors: [], faults: [] }),
  assertLocked: () =>
    locked() ? Promise.resolve() : Promise.reject(new AuditAnchorBucketNotLockedError()),
});

describe('the readiness of the audit anchors', () => {
  it('is down without a bucket, with a warning at start', async () => {
    const log = logger();

    const { anchors, status } = await watchAnchorStore(null, log);

    expect([anchors, status(), log.codes]).toEqual([null, 'down', ['AUDIT_ANCHOR_NOT_CONFIGURED']]);
  });

  it('is up for a locked bucket, and says nothing', async () => {
    const log = logger();

    const { status } = await watchAnchorStore(
      store(() => true),
      log,
    );

    expect([status(), log.codes]).toEqual(['up', []]);
  });

  it('is down for a bucket that cannot be confirmed, until a later check passes', async () => {
    const log = logger();
    let locked = false;

    const { anchors, status } = await watchAnchorStore(
      store(() => locked),
      log,
    );

    expect([status(), log.codes]).toEqual(['down', ['AUDIT_ANCHOR_UNUSABLE']]);
    locked = true;
    await anchors?.assertLocked();
    expect(status()).toBe('up');
  });
});
