/**
 * The orphan sweep as the worker runs it: real PostgreSQL under `pm_app` and row-level security,
 * and a real store signed in with the shipped sweep policy.
 */
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { attachmentOrphanSweepJob } from '../src/modules/attachments/attachment.orphan-sweep.job.js';
import { DrizzleAttachmentRepository } from '../src/modules/attachments/attachment.repository.js';
import { SystemAttachmentRuntime } from '../src/modules/attachments/attachment.runtime.js';
import { type Database } from '../src/platform/database/database.js';
import { projects, tenants, users } from '../src/platform/database/schema/index.js';
import type { JobSummary, SweepMode } from '../src/platform/jobs/define-job.js';
import { S3ObjectStorage } from '../src/platform/storage/index.js';
import {
  PROJECT_1,
  PROJECT_2,
  RECORD_ID,
  TENANT_A,
  TENANT_B,
  USER_1,
} from './support/attachments-fixtures.js';
import { recordingLogger } from './events/support.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type MinioFixture, startMinio } from './support/minio.js';

const DAY_MS = 86_400_000;
const PENDING = `pending/${TENANT_A}/${PROJECT_1}/11111111-0000-4000-8000-000000000001`;
const KEPT = `t/${TENANT_A}/${PROJECT_1}/stored/11111111-0000-4000-8000-000000000002`;
const ORPHAN = `t/${TENANT_B}/${PROJECT_2}/stored/11111111-0000-4000-8000-000000000003`;

let postgres: MigratedPostgres;
let database: Database;
let minio: MinioFixture;
let sweeper: S3Client;

beforeAll(async () => {
  [postgres, minio] = await Promise.all([startMigratedPostgres(), startMinio()]);
  await drizzle(postgres.adminPool)
    .insert(tenants)
    .values([
      { id: TENANT_A, name: 'Tenant A' },
      { id: TENANT_B, name: 'Tenant B' },
    ]);
  await drizzle(postgres.adminPool)
    .insert(users)
    .values({ id: USER_1, tenantId: TENANT_A, displayName: 'Uploader A' });
  await drizzle(postgres.adminPool)
    .insert(projects)
    .values({ id: PROJECT_1, tenantId: TENANT_A, name: 'A / Tower 1' });
  database = postgres.createAppDatabase(2);
  sweeper = minio.clientFor(minio.sweeper);
  const repository = new DrizzleAttachmentRepository(database);
  for (const [index, key, status] of [
    [1, PENDING, 'pending_upload'],
    [2, KEPT, 'clean'],
  ] as const) {
    await repository.insert(
      {
        id: `11111111-0000-4000-8000-00000000000${String(index)}`,
        tenantId: TENANT_A,
        projectId: PROJECT_1,
        recordType: 'rfi',
        recordId: RECORD_ID,
        uploadedBy: USER_1,
        originalFilename: 'plan.pdf',
        declaredContentType: 'application/pdf',
        sizeBytes: 4,
        status,
        storageKey: key,
        createdAt: new Date(),
      },
      new Date(),
    );
  }
  for (const Key of [PENDING, KEPT, ORPHAN]) {
    await minio.client.send(
      new PutObjectCommand({ Bucket: minio.config.bucket, Key, Body: 'data' }),
    );
  }
  // The store stamps objects with its own clock, so the sweep's "now" moves instead.
  vi.spyOn(SystemAttachmentRuntime.prototype, 'now').mockImplementation(
    () => new Date(Date.now() + 2 * DAY_MS),
  );
});

afterAll(async () => {
  vi.restoreAllMocks();
  sweeper.destroy();
  await minio.stop();
  await postgres.stop();
});

async function runJob(orphanSweep: SweepMode, from: Database = database): Promise<JobSummary> {
  const identity = minio.sweeper;
  const plan = attachmentOrphanSweepJob.create({
    database: from,
    storage: new S3ObjectStorage({ ...minio.config, ...identity, upload: identity }),
    orphanSweep,
    timers: { unavailable: 'not part of this job' },
    logger: recordingLogger(),
  });
  if (!('run' in plan)) {
    throw new Error(plan.unavailable);
  }
  let cursor: string | undefined;
  return plan.run({
    signal: new AbortController().signal,
    state: {
      read: () => Promise.resolve(cursor),
      write: (value) => {
        cursor = value;
        return Promise.resolve();
      },
    },
  });
}

const stored = async (): Promise<string[]> => {
  const listing = await minio.client.send(
    new ListObjectsV2Command({ Bucket: minio.config.bucket }),
  );
  return (listing.Contents ?? []).map((object) => object.Key ?? '').sort();
};

const statuses = async (): Promise<string[]> => {
  const result = await postgres.adminPool.query<{ status: string }>(
    'select status from attachments order by id',
  );
  return result.rows.map((row) => row.status);
};

describe('the orphan sweep job', () => {
  it('learns from row-level security which tenants the database knows', async () => {
    const repository = new DrizzleAttachmentRepository(database);

    await expect(repository.tenantExists(TENANT_B)).resolves.toBe(true);
    await expect(repository.tenantExists(RECORD_ID)).resolves.toBe(false);
    await expect(repository.holdsAnyTenant()).resolves.toBe(true);
  });

  it('counts and changes nothing in a dry run', async () => {
    await expect(runJob('dry-run')).resolves.toMatchObject({
      examined: 3,
      wouldDelete: 2,
      deleted: 0,
      kept: 1,
      complete: 1,
      dryRun: 1,
    });
    await expect(stored()).resolves.toEqual([PENDING, KEPT, ORPHAN].sort());
    await expect(statuses()).resolves.toEqual(['pending_upload', 'clean']);
  });

  it('removes the abandoned and the unreferenced, and keeps what a row refers to', async () => {
    await expect(runJob('delete')).resolves.toMatchObject({
      examined: 3,
      deleted: 2,
      failed: 0,
      kept: 1,
      dryRun: 0,
    });
    await expect(stored()).resolves.toEqual([KEPT]);
    await expect(statuses()).resolves.toEqual(['deleted', 'clean']);
  });

  it('judges nothing by a database that holds no tenant', async () => {
    // The same store, another database: freshly migrated, nobody in it.
    const empty = await startMigratedPostgres();
    try {
      const other = empty.createAppDatabase(1);
      await expect(new DrizzleAttachmentRepository(other).holdsAnyTenant()).resolves.toBe(false);
      await expect(runJob('delete', other)).rejects.toMatchObject({
        code: 'ORPHAN_SWEEP_NO_TENANT',
      });
      await expect(stored()).resolves.toEqual([KEPT]);
    } finally {
      await empty.stop();
    }
  });

  it('runs with an identity that can neither read nor write a file', async () => {
    const Bucket = minio.config.bucket;
    await expect(sweeper.send(new GetObjectCommand({ Bucket, Key: KEPT }))).rejects.toMatchObject({
      name: 'AccessDenied',
    });
    await expect(
      sweeper.send(new PutObjectCommand({ Bucket, Key: KEPT, Body: 'x' })),
    ).rejects.toMatchObject({ name: 'AccessDenied' });
  });
});
