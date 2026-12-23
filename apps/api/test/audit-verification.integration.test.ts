import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { AuditAnchorBucketNotLockedError } from '../src/platform/audit/audit-anchor-store.js';
import {
  AuditChainFailedError,
  MAXIMUM_LIMIT_MS,
  timeLimitFor,
  verifyAndAnchor,
} from '../src/platform/audit/audit-verification.job.js';
import { S3AuditAnchorStore } from '../src/platform/audit/s3-audit-anchor-store.js';
import { createPool } from '../src/platform/database/create-pool.js';
import { assertRestrictedRuntimeRole } from '../src/platform/database/runtime-role.js';
import { recordingLogger } from './events/support.js';
import {
  anchorNow,
  anchorsOf,
  bucket,
  chainOf,
  check,
  day,
  EVENTS,
  harness,
  installation,
  removeAbove,
  runJob,
  store,
  useAuditAnchorFixture,
} from './support/audit-anchoring.js';
import { failureMessage } from './support/audit-harness.js';

useAuditAnchorFixture();

const down = () => new S3AuditAnchorStore({ ...bucket, endpoint: 'http://127.0.0.1:1' });

describe('checking a chain against its anchors', () => {
  it('passes a whole chain, read page by page, with and without an anchor', async () => {
    const tenantId = await chainOf();

    expect(await check(tenantId)).toMatchObject({ outcome: 'no_anchor', headSeq: EVENTS });
    await anchorNow(tenantId);
    await harness.appendEvents(tenantId, 2);

    expect(await check(tenantId)).toMatchObject({
      outcome: 'intact',
      headSeq: EVENTS + 2,
      anchorsCompared: 1,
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

    expect(await check(tenantId, null)).toMatchObject({ outcome: 'intact', headSeq: 3 });
  });

  it('finds that every entry is gone while an anchor remains', async () => {
    const tenantId = await chainOf();
    await anchorNow(tenantId);

    await removeAbove(tenantId, 0);

    expect(await check(tenantId)).toMatchObject({ outcome: 'shorter_than_anchor', headSeq: 0 });
  });
});

describe('the manual command', () => {
  const run = (args: readonly string[], endpoint = bucket.endpoint ?? '') =>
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
          S3_REGION: bucket.region,
          S3_FORCE_PATH_STYLE: 'true',
          AUDIT_ANCHOR_S3_BUCKET: bucket.bucket,
          AUDIT_ANCHOR_S3_ACCESS_KEY_ID: bucket.accessKeyId,
          AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY: bucket.secretAccessKey,
        },
      },
    ).then(
      () => 0,
      (error: unknown) => (error as { code: number }).code,
    );

  it('compares with the anchors only when asked, and tells the outcomes apart', async () => {
    const tenantId = await chainOf();
    expect(await run([tenantId, '--anchors'])).toBe(2);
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

  // The one tenant keeps its entries from test to test: the order of the next ones matters.
  it('anchors the verified head once a day, and warns only when there is no anchor', async () => {
    await harness.appendEvents(installation, EVENTS);

    const first = runJob();
    expect(await first.result).toEqual({
      verified: 1,
      headSeq: EVENTS,
      anchorsCompared: 0,
      anchorsWritten: 1,
      anchorConfigured: 1,
    });
    expect(first.counted).toEqual(['no_anchor']);
    expect(first.logged('AUDIT_CHAIN_UNANCHORED')).toHaveLength(1);

    await harness.appendEvents(installation, 1);
    const second = runJob();
    expect(await second.result).toMatchObject({
      headSeq: EVENTS + 1,
      anchorsCompared: 1,
      anchorsWritten: 0,
    });
    expect(second.counted).toEqual(['intact']);
    expect(second.logged('AUDIT_CHAIN_UNANCHORED')).toHaveLength(0);
    expect(await anchorsOf(installation)).toMatchObject([{ seq: EVENTS }]);
  });

  it('verifies without a bucket and says that nothing is anchored', async () => {
    expect(await runJob(null).result).toMatchObject({ verified: 1, anchorConfigured: 0 });
  });

  it('fails while the store is down, after walking the chain', async () => {
    const anchors = down();

    await expect(check(await chainOf(1), anchors)).rejects.toMatchObject({
      name: 'ObjectStorageError',
    });
    await expect(runJob(anchors).result).rejects.toMatchObject({ name: 'ObjectStorageError' });
    anchors.close();
  });

  it('fails on a bucket without object lock and writes nothing there', async () => {
    const unlocked = {
      put: () => Promise.reject(new Error('must not be written')),
      read: () => Promise.resolve({ anchors: [], faults: [] }),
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
    await anchorNow(installation, day('2026-04-01')());
    await removeAbove(installation, 2);

    const { result, logged } = runJob(store, { now: day('2026-04-02') });

    await expect(result).rejects.toBeInstanceOf(AuditChainFailedError);
    expect(logged('AUDIT_CHAIN_FAILED')).toEqual([
      expect.objectContaining({ outcome: 'shorter_than_anchor', headSeq: 2 }),
    ]);
    expect(await anchorsOf(installation)).toHaveLength(1);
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

    await expect(runJob(anchors).result).rejects.toBeInstanceOf(AuditChainFailedError);
    anchors.close();
  });

  it('gives a long chain more time, up to a ceiling', () => {
    expect([timeLimitFor(0), timeLimitFor(1_800_000)]).toEqual([3_600_000, 3_600_000]);
    expect(timeLimitFor(5_000_000)).toBe(10_000_000);
    expect(timeLimitFor(1_000_000_000)).toBe(MAXIMUM_LIMIT_MS);
  });
});
