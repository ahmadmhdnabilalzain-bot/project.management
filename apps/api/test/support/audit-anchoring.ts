/**
 * What the tests of the audit verification share: the database, the store, and a locked bucket of
 * its own for each test, because a verification looks at every object of its bucket.
 */
import { randomUUID } from 'node:crypto';
import { CreateBucketCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import type { ObjectStorageConfig } from '../../src/config/index.js';
import type { AuditAnchor } from '../../src/platform/audit/audit-anchor-store.js';
import { verifyAndAnchor } from '../../src/platform/audit/audit-verification.job.js';
import { checkChain } from '../../src/platform/audit/chain-check.js';
import { S3AuditAnchorStore } from '../../src/platform/audit/s3-audit-anchor-store.js';
import type { TypedCounter } from '../../src/platform/telemetry/metrics/instruments.js';
import { recordingLogger } from '../events/support.js';
import { startAuditHarness, type AuditHarness } from './audit-harness.js';
import { type MinioFixture, startMinio } from './minio.js';

export const EVENTS = 5;
const PAGE = 2;

export let harness: AuditHarness;
export let minio: MinioFixture;
/** The bucket of this test, written by an administrator of the store. */
export let bucket: ObjectStorageConfig;
export let store: S3AuditAnchorStore;
/** The one tenant of the installation, which the job asks the database for. */
export const installation = randomUUID();

export function useAuditAnchorFixture(): void {
  beforeAll(async () => {
    [harness, minio] = await Promise.all([startAuditHarness(), startMinio()]);
    await harness.adminPool.query(`insert into tenants (id, name) values ($1, 'Tenant')`, [
      installation,
    ]);
  });
  beforeEach(async () => {
    const name = `anchors-${randomUUID()}`;
    await minio.client.send(
      new CreateBucketCommand({ Bucket: name, ObjectLockEnabledForBucket: true }),
    );
    bucket = { ...minio.anchors, ...minio.unrestricted.upload, bucket: name };
    store = new S3AuditAnchorStore(bucket);
  });
  afterEach(() => {
    store.close();
  });
  afterAll(async () => {
    await Promise.all([harness.stop(), minio.stop()]);
  });
}

export const chainOf = async (count = EVENTS): Promise<string> => {
  const tenantId = randomUUID();
  await harness.appendEvents(tenantId, count);
  return tenantId;
};

export const check = (tenantId: string, anchors: S3AuditAnchorStore | null = store) =>
  checkChain(harness.auditor, tenantId, { anchors, pageSize: PAGE });

export const headOf = async (tenantId: string): Promise<{ seq: number; headHash: string }> => {
  const { headSeq, headHash } = await check(tenantId, null);
  if (headSeq === undefined || headHash === undefined) {
    throw new Error('the chain is broken');
  }
  return { seq: headSeq, headHash };
};

/** Anchors the head as the job would have on that day. */
export const anchorNow = async (tenantId: string, anchoredAt = new Date()) => {
  const anchor = { tenantId, ...(await headOf(tenantId)), anchoredAt };
  return { anchor, result: await store.put(anchor) };
};

/** What someone who can write the bucket can add: any bytes under any key. */
export const plant = async (key: string, body: AuditAnchor | string): Promise<void> => {
  await minio.client.send(
    new PutObjectCommand({
      Bucket: bucket.bucket,
      Key: key,
      Body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
};

export const anchorsOf = async (tenantId: string): Promise<readonly AuditAnchor[]> =>
  (await store.read(new Date())).anchors
    .map(({ anchor }) => anchor)
    .filter((anchor) => anchor.tenantId === tenantId);

export const removeAbove = (tenantId: string, seq: number): Promise<void> =>
  harness.tamper([[`delete from audit_event where tenant_id = $1 and seq > $2`, [tenantId, seq]]]);

export const day = (date: string) => (): Date => new Date(`${date}T02:00:00Z`);

/** One run of the job, with what it logged and counted. */
export function runJob(
  anchors: S3AuditAnchorStore | null = store,
  { now = day('2026-04-01'), database = harness.auditor } = {},
) {
  const logger = recordingLogger();
  const counted: unknown[] = [];
  const checks: TypedCounter<'pm.audit.chain.checks'> = {
    add: (_value, attributes) => {
      counted.push(attributes['pm.audit.outcome']);
    },
  };
  const result = verifyAndAnchor(
    { audit: { database, anchors }, logger, checks, now },
    new AbortController().signal,
  );
  const logged = (code: string): Record<string, unknown>[] =>
    logger.lines
      .map((line) => JSON.parse(line) as { fields: Record<string, unknown> })
      .map(({ fields }) => fields)
      .filter((fields) => fields['code'] === code);
  return { result, logged, counted };
}
