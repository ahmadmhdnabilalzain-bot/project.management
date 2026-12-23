/** The anchors themselves: what the locked bucket keeps, and what added objects cannot hide. */
import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, ListObjectVersionsCommand } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { AuditAnchorBucketNotLockedError } from '../src/platform/audit/audit-anchor-store.js';
import { AuditChainFailedError } from '../src/platform/audit/audit-verification.job.js';
import { anchorKey, S3AuditAnchorStore } from '../src/platform/audit/s3-audit-anchor-store.js';
import type { Database } from '../src/platform/database/database.js';
import {
  anchorNow,
  anchorsOf,
  bucket,
  chainOf,
  check,
  EVENTS,
  harness,
  headOf,
  installation,
  minio,
  plant,
  removeAbove,
  runJob,
  store,
  useAuditAnchorFixture,
} from './support/audit-anchoring.js';

useAuditAnchorFixture();

const versionsOf = async (key: string) => {
  const listed = await minio.client.send(
    new ListObjectVersionsCommand({ Bucket: bucket.bucket, Prefix: key }),
  );
  return listed.Versions ?? [];
};

describe('the anchor bucket', () => {
  it('is confirmed as locked, and a bucket without object lock is refused', async () => {
    await expect(store.assertLocked()).resolves.toBeUndefined();

    const unlocked = new S3AuditAnchorStore({ ...bucket, bucket: minio.config.bucket });
    await expect(unlocked.assertLocked()).rejects.toBeInstanceOf(AuditAnchorBucketNotLockedError);
    unlocked.close();
  });

  it('keeps the first anchor of a day, also against a later write and a delete marker', async () => {
    const tenantId = await chainOf();
    const first = await anchorNow(tenantId, new Date('2026-03-01T01:00:00Z'));
    await harness.appendEvents(tenantId, 2);

    const second = await anchorNow(tenantId, new Date('2026-03-01T23:00:00Z'));

    expect([first.result, second.result]).toEqual(['written', 'already_anchored']);
    const key = anchorKey(first.anchor);
    expect(await versionsOf(key)).toHaveLength(1);
    // What an administrator of the store can still do: neither removes the locked version.
    await plant(key, { ...first.anchor, seq: 1 });
    await minio.client.send(new DeleteObjectCommand({ Bucket: bucket.bucket, Key: key }));
    const [oldest] = (await versionsOf(key)).slice(-1);
    await expect(
      minio.client.send(
        new DeleteObjectCommand({ Bucket: bucket.bucket, Key: key, VersionId: oldest?.VersionId }),
      ),
    ).rejects.toThrow();
    expect(await anchorsOf(tenantId)).toEqual([first.anchor]);
    // The second, different one is reported; the first one counts and the chain still passes.
    expect(await check(tenantId)).toMatchObject({
      outcome: 'intact',
      faults: [{ key, fault: 'second_anchor' }],
    });
  });

  it('serves its own identity: write and read, and no way to delete', async () => {
    const own = new S3AuditAnchorStore(minio.anchors);
    const anchor = {
      tenantId: installation,
      seq: 1,
      headHash: 'a'.repeat(64),
      anchoredAt: new Date('2026-03-01T01:00:00Z'),
    };

    await expect(own.assertLocked()).resolves.toBeUndefined();
    expect(await own.put(anchor)).toBe('written');
    expect((await own.read(new Date())).anchors).toEqual([{ key: anchorKey(anchor), anchor }]);
    const client = minio.clientFor(minio.anchors);
    await expect(
      client.send(
        new DeleteObjectCommand({ Bucket: minio.anchors.bucket, Key: anchorKey(anchor) }),
      ),
    ).rejects.toMatchObject({ name: 'AccessDenied' });
    client.destroy();
    own.close();
  });
});

describe('every anchor counts', () => {
  it('is not overridden by an object added for a far day', async () => {
    const tenantId = await chainOf();
    await anchorNow(tenantId, new Date('2026-03-01T01:00:00Z'));
    await removeAbove(tenantId, 3);
    const forged = {
      tenantId,
      ...(await headOf(tenantId)),
      anchoredAt: new Date('2099-01-01T00:00:00Z'),
    };
    await plant(anchorKey(forged), forged);

    expect(await check(tenantId)).toMatchObject({
      outcome: 'shorter_than_anchor',
      anchor: { seq: EVENTS },
      faults: [{ fault: 'future_date' }],
    });
  });

  it('is compared, also when later days match a rewritten chain', async () => {
    const tenantId = await chainOf();
    await anchorNow(tenantId, new Date('2026-03-01T01:00:00Z'));
    await removeAbove(tenantId, 3);
    await harness.appendEvents(tenantId, 4);
    await anchorNow(tenantId, new Date('2026-03-02T01:00:00Z'));

    expect(await check(tenantId)).toMatchObject({
      outcome: 'differs_from_anchor',
      anchor: { seq: EVENTS },
      anchorsCompared: 2,
    });
  });

  it.each([
    ['bad_key', (tenantId: string) => `audit-anchors/${tenantId}/latest.json`, '2026-03-01'],
    ['bad_key', () => 'audit-anchors/note.txt', '2026-03-01'],
    [
      'date_mismatch',
      (tenantId: string) => `audit-anchors/${tenantId}/2026-02-01.json`,
      '2026-03-01',
    ],
    [
      'future_date',
      (tenantId: string) => `audit-anchors/${tenantId}/2099-01-01.json`,
      '2099-01-01',
    ],
  ])('fails on an object that is a %s', async (fault, keyOf, date) => {
    const tenantId = await chainOf();
    const anchor = {
      tenantId,
      ...(await headOf(tenantId)),
      anchoredAt: new Date(`${date}T01:00:00Z`),
    };
    await plant(keyOf(tenantId), anchor);

    expect(await check(tenantId)).toMatchObject({
      outcome: 'anchor_fault',
      faults: [{ key: keyOf(tenantId), fault }],
    });
  });

  it('fails on an object that holds no anchor', async () => {
    const tenantId = await chainOf();
    await plant(`audit-anchors/${tenantId}/2026-03-01.json`, '{"seq":');

    expect(await check(tenantId)).toMatchObject({
      outcome: 'anchor_fault',
      faults: [{ fault: 'unreadable' }],
    });
  });
});

describe('anchors of a tenant the database does not report', () => {
  const planted = async (): Promise<string> => {
    const tenantId = randomUUID();
    const anchor = {
      tenantId,
      seq: 9,
      headHash: 'b'.repeat(64),
      anchoredAt: new Date('2026-03-01T01:00:00Z'),
    };
    await plant(anchorKey(anchor), anchor);
    return anchorKey(anchor);
  };

  const failureOf = (key: string) =>
    expect.objectContaining({
      outcome: 'anchor_fault',
      faults: [{ key, fault: 'foreign_tenant' }],
    }) as object;

  it('fail the run, which writes nothing and is logged and counted', async () => {
    await harness.appendEvents(installation, EVENTS);
    const key = await planted();

    const { result, logged, counted } = runJob();

    await expect(result).rejects.toBeInstanceOf(AuditChainFailedError);
    expect(logged('AUDIT_CHAIN_FAILED')).toEqual([failureOf(key)]);
    expect(counted).toEqual(['anchor_fault']);
    expect(await anchorsOf(installation)).toEqual([]);
  });

  it('fail the run also when the database reports no tenant at all', async () => {
    const key = await planted();
    const emptied = {
      client: { execute: () => Promise.resolve({ rows: [{ id: null }] }) },
    } as unknown as Database;

    const { result, logged } = runJob(store, { database: emptied });

    await expect(result).rejects.toBeInstanceOf(AuditChainFailedError);
    expect(logged('AUDIT_CHAIN_FAILED')).toEqual([failureOf(key)]);
  });
});
