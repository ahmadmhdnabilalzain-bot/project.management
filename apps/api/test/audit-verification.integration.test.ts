import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import {
  DeleteObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditAnchorBucketNotLockedError } from '../src/platform/audit/audit-anchor-store.js';
import {
  AuditChainFailedError,
  verifyAndAnchor,
} from '../src/platform/audit/audit-verification.job.js';
import { checkChain } from '../src/platform/audit/chain-check.js';
import { anchorKey, S3AuditAnchorStore } from '../src/platform/audit/s3-audit-anchor-store.js';
import { assertRestrictedRuntimeRole } from '../src/platform/database/runtime-role.js';
import { createPool } from '../src/platform/database/create-pool.js';
import { recordingLogger } from './events/support.js';
import { failureMessage, startAuditHarness, type AuditHarness } from './support/audit-harness.js';
import { type MinioFixture, startMinio } from './support/minio.js';

const EVENTS = 5;
const PAGE = 2;

let harness: AuditHarness;
let minio: MinioFixture;
let store: S3AuditAnchorStore;
/** The one tenant of the installation, which the job asks the database for. */
const installation = randomUUID();

beforeAll(async () => {
  [harness, minio] = await Promise.all([startAuditHarness(), startMinio()]);
  await harness.adminPool.query(`insert into tenants (id, name) values ($1, 'Tenant')`, [
    installation,
  ]);
  store = new S3AuditAnchorStore(minio.anchors);
});

afterAll(async () => {
  store.close();
  await Promise.all([harness.stop(), minio.stop()]);
});

const chainOf = async (count = EVENTS): Promise<string> => {
  const tenantId = randomUUID();
  await harness.appendEvents(tenantId, count);
  return tenantId;
};

const check = (tenantId: string, anchors: S3AuditAnchorStore | null = store) =>
  checkChain(harness.auditor, tenantId, { anchors, pageSize: PAGE });

/** Anchors the head as the job would have on that day. */
const anchorNow = async (tenantId: string, anchoredAt = new Date()) => {
  const head = await check(tenantId, null);
  if (head.outcome !== 'intact') {
    throw new Error(`cannot anchor a chain that is ${head.outcome}`);
  }
  const anchor = { tenantId, seq: head.headSeq, headHash: head.headHash, anchoredAt };
  return { anchor, result: await store.put(anchor) };
};

const removeAbove = (tenantId: string, seq: number) =>
  harness.tamper([[`delete from audit_event where tenant_id = $1 and seq > $2`, [tenantId, seq]]]);

const versionsOf = async (key: string) => {
  const listed = await minio.client.send(
    new ListObjectVersionsCommand({ Bucket: minio.anchors.bucket, Prefix: key }),
  );
  return listed.Versions ?? [];
};

describe('checking a chain against its anchor', () => {
  it('passes a whole chain, read page by page, with and without an anchor', async () => {
    const tenantId = await chainOf();

    expect(await check(tenantId)).toMatchObject({ outcome: 'intact', headSeq: EVENTS });
    await anchorNow(tenantId);
    await harness.appendEvents(tenantId, 2);

    expect(await check(tenantId)).toMatchObject({
      outcome: 'intact',
      headSeq: EVENTS + 2,
      anchor: { seq: EVENTS },
    });
  });

  it('finds a changed entry', async () => {
    const tenantId = await chainOf();
    await harness.tamper([
      [`update audit_event set action = 'x.y' where tenant_id = $1 and seq = 3`, [tenantId]],
    ]);

    expect(await check(tenantId)).toMatchObject({
      outcome: 'broken',
      brokenAtSeq: 3,
      reason: 'hash_mismatch',
    });
  });

  it('finds a removed middle entry', async () => {
    const tenantId = await chainOf();
    await harness.tamper([
      [`delete from audit_event where tenant_id = $1 and seq = 3`, [tenantId]],
    ]);

    expect(await check(tenantId)).toMatchObject({
      outcome: 'broken',
      brokenAtSeq: 3,
      reason: 'seq_gap',
    });
  });

  it('finds a removed tail by its anchor', async () => {
    const tenantId = await chainOf();
    await anchorNow(tenantId);

    await removeAbove(tenantId, 3);

    expect(await check(tenantId)).toMatchObject({
      outcome: 'shorter_than_anchor',
      headSeq: 3,
      anchor: { seq: EVENTS },
    });
  });

  it('finds a tail that was removed and written again', async () => {
    const tenantId = await chainOf();
    await anchorNow(tenantId);

    await removeAbove(tenantId, 3);
    await harness.appendEvents(tenantId, 4);

    expect(await check(tenantId)).toMatchObject({ outcome: 'differs_from_anchor', headSeq: 7 });
  });

  it('cannot see a removed tail without an anchor: the documented limit', async () => {
    const tenantId = await chainOf();

    await removeAbove(tenantId, 3);

    expect(await check(tenantId)).toMatchObject({ outcome: 'intact', headSeq: 3 });
  });

  it('finds that every entry is gone while an anchor remains', async () => {
    const tenantId = await chainOf();
    await anchorNow(tenantId);

    await removeAbove(tenantId, 0);

    expect(await check(tenantId)).toMatchObject({ outcome: 'shorter_than_anchor', headSeq: 0 });
  });
});

describe('the anchor bucket', () => {
  it('is confirmed as locked, and a bucket without object lock is refused', async () => {
    await expect(store.assertLocked()).resolves.toBeUndefined();

    const unlocked = new S3AuditAnchorStore({
      ...minio.anchors,
      ...minio.unrestricted.upload,
      bucket: minio.config.bucket,
    });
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
    await minio.client.send(
      new PutObjectCommand({
        Bucket: minio.anchors.bucket,
        Key: key,
        Body: JSON.stringify({ ...first.anchor, seq: 1 }),
      }),
    );
    await minio.client.send(new DeleteObjectCommand({ Bucket: minio.anchors.bucket, Key: key }));
    const [oldest] = (await versionsOf(key)).slice(-1);
    await expect(
      minio.client.send(
        new DeleteObjectCommand({
          Bucket: minio.anchors.bucket,
          Key: key,
          VersionId: oldest?.VersionId,
        }),
      ),
    ).rejects.toThrow();
    expect(await store.newest(tenantId)).toEqual(first.anchor);
  });

  it('reads the anchor of the latest day', async () => {
    const tenantId = await chainOf();
    await anchorNow(tenantId, new Date('2026-03-01T01:00:00Z'));
    await harness.appendEvents(tenantId, 1);
    const { anchor } = await anchorNow(tenantId, new Date('2026-03-02T01:00:00Z'));

    expect(await store.newest(tenantId)).toEqual(anchor);
    expect(await store.newest(randomUUID())).toBeUndefined();
  });

  it('gives its identity no way to delete', async () => {
    const tenantId = await chainOf(1);
    const { anchor } = await anchorNow(tenantId);
    const own = minio.clientFor(minio.anchors);

    await expect(
      own.send(new DeleteObjectCommand({ Bucket: minio.anchors.bucket, Key: anchorKey(anchor) })),
    ).rejects.toMatchObject({ name: 'AccessDenied' });
    own.destroy();
  });
});

describe('the manual command', () => {
  const run = (args: readonly string[], endpoint = minio.anchors.endpoint ?? '') =>
    promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'src/platform/audit/cli/verify-chain.ts', ...args],
      {
        env: {
          PATH: process.env['PATH'] ?? '',
          NODE_ENV: 'test',
          DEPLOYMENT_PROFILE: 'local',
          AUDIT_VERIFY_DATABASE_URL: harness.auditorUrl,
          S3_ENDPOINT: endpoint,
          S3_REGION: minio.anchors.region,
          S3_FORCE_PATH_STYLE: 'true',
          AUDIT_ANCHOR_S3_BUCKET: minio.anchors.bucket,
          AUDIT_ANCHOR_S3_ACCESS_KEY_ID: minio.anchors.accessKeyId,
          AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY: minio.anchors.secretAccessKey,
        },
      },
    ).then(
      () => 0,
      (error: unknown) => (error as { code: number }).code,
    );

  it('compares with the anchors only when asked, and tells the outcomes apart', async () => {
    const tenantId = await chainOf();
    await anchorNow(tenantId);
    expect(await run([tenantId, '--anchors'])).toBe(0);

    await removeAbove(tenantId, 3);

    expect(await run([tenantId])).toBe(0);
    expect(await run([tenantId, '--anchors'])).toBe(1);
    expect(await run([tenantId, '2'])).toBe(0);
    expect(await run([tenantId, '--anchors'], 'http://127.0.0.1:1')).toBe(2);
    expect(await run([tenantId, '2', '--anchors'])).toBe(2);
  });
});

describe('the daily job', () => {
  const down = () => new S3AuditAnchorStore({ ...minio.anchors, endpoint: 'http://127.0.0.1:1' });
  const day = (date: string) => () => new Date(`${date}T02:00:00Z`);
  const run = (anchors: S3AuditAnchorStore | null, now = day('2026-04-01')) => {
    const logger = recordingLogger();
    const result = verifyAndAnchor(
      { audit: { database: harness.auditor, anchors }, logger, now },
      new AbortController().signal,
    );
    return { result, logger };
  };

  it('connects as a login that can read the log and write nothing', async () => {
    const pool = createPool(
      { url: harness.auditorUrl, poolMax: 1, connectTimeoutMs: 5_000, statementTimeoutMs: 5_000 },
      () => undefined,
    );
    await expect(assertRestrictedRuntimeRole(pool, 'audit')).resolves.toBeUndefined();
    for (const statement of [
      'delete from audit_event',
      "update audit_event set action = 'x.y'",
      'select 1 from tenants',
    ]) {
      expect(await failureMessage(pool.query(statement))).toMatch(/permission denied/);
    }
    await pool.end();
  });

  it('anchors the verified head once a day, however often it runs', async () => {
    await harness.appendEvents(installation, EVENTS);

    expect(await run(store).result).toEqual({
      verified: 1,
      headSeq: EVENTS,
      anchorsWritten: 1,
      anchorConfigured: 1,
    });
    await harness.appendEvents(installation, 1);
    expect(await run(store).result).toMatchObject({ headSeq: EVENTS + 1, anchorsWritten: 0 });
    expect(await store.newest(installation)).toMatchObject({ seq: EVENTS });
  });

  it('verifies without a bucket and says that nothing is anchored', async () => {
    expect(await run(null).result).toMatchObject({ verified: 1, anchorConfigured: 0 });
  });

  it('fails while the store is down, after walking the chain', async () => {
    const anchors = down();

    await expect(check(await chainOf(1), anchors)).rejects.toMatchObject({
      name: 'ObjectStorageError',
    });
    await expect(run(anchors).result).rejects.toMatchObject({ name: 'ObjectStorageError' });
    anchors.close();
  });

  it('fails on a bucket without object lock and writes nothing there', async () => {
    const unlocked = {
      put: () => Promise.reject(new Error('must not be written')),
      newest: () => Promise.resolve(undefined),
      assertLocked: () => Promise.reject(new AuditAnchorBucketNotLockedError()),
    };

    await expect(
      verifyAndAnchor(
        { audit: { database: harness.auditor, anchors: unlocked }, logger: recordingLogger() },
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(AuditAnchorBucketNotLockedError);
  });

  it('fails loudly on a shorter chain, repairs nothing and writes no new anchor', async () => {
    await removeAbove(installation, 2);

    const { result, logger } = run(store, day('2026-04-02'));

    await expect(result).rejects.toBeInstanceOf(AuditChainFailedError);
    const failures = logger.lines
      .map((line) => JSON.parse(line) as { fields: Record<string, unknown> })
      .filter(({ fields }) => fields['code'] === 'AUDIT_CHAIN_FAILED');
    expect(failures.map(({ fields }) => fields)).toEqual([
      expect.objectContaining({
        outcome: 'shorter_than_anchor',
        anchorSeq: EVENTS,
        headSeq: 2,
      }),
    ]);
    expect(await store.newest(installation)).toMatchObject({ seq: EVENTS });
    const { rows } = await harness.adminPool.query(
      'select count(*)::int as n from audit_event where tenant_id = $1',
      [installation],
    );
    expect(rows).toEqual([{ n: 2 }]);
  });

  it('reports a broken link even while the store is down', async () => {
    await harness.tamper([
      [`update audit_event set action = 'x.y' where tenant_id = $1 and seq = 1`, [installation]],
    ]);
    const anchors = down();

    await expect(run(anchors).result).rejects.toBeInstanceOf(AuditChainFailedError);
    anchors.close();
  });
});
