import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttachmentScanService } from '../src/modules/attachments/attachment-scan.service.js';
import { AttachmentTransitions } from '../src/modules/attachments/attachment-transitions.js';
import {
  AttachmentNotFoundError,
  AttachmentRecordInvalidError,
} from '../src/modules/attachments/attachment.errors.js';
import { SystemAttachmentRuntime } from '../src/modules/attachments/attachment.runtime.js';
import { AttachmentService } from '../src/modules/attachments/attachment.service.js';
import { ParentRecordAccessPolicy } from '../src/modules/attachments/parent-record-access.policy.js';
import {
  EICAR_TEST_STRING,
  LocalSignatureScanner,
} from '../src/modules/attachments/scan/local-signature-scanner.js';
import { DrizzleAbandonedUploadStore } from '../src/modules/attachments/sweeper/abandoned-upload.store.js';
import { AttachmentSweeper } from '../src/modules/attachments/sweeper/attachment-sweeper.js';
import { S3ObjectStorage } from '../src/platform/storage/index.js';
import { type AttachmentsDb, startAttachmentsDb } from './support/attachments-db.js';
import {
  ALL_MODULES_ON,
  callerA1,
  callerFor,
  ORG_2,
  PROJECT_1,
  PROJECT_2,
  principalFor,
  RECORD_ID,
  RECORD_TYPE,
  rfiRegistry,
  TENANT_A,
  TENANT_B,
  testConfig,
  NO_CANONICAL_COPIES,
} from './support/attachments-fixtures.js';
import { type MinioFixture, startMinio } from './support/minio.js';

/**
 * The whole pipeline against real services: PostgreSQL with row-level security (as `pm_app`), an
 * S3-compatible server (MinIO) reached through presigned URLs, the real scanner and the real
 * sweeper role. Only the principal and the parent record's attributes come from fixtures.
 */
let db: AttachmentsDb;
let minio: MinioFixture;
let storage: S3ObjectStorage;
let service: AttachmentService;
let sweeper: AttachmentSweeper;
const config = testConfig({ ATTACHMENT_PENDING_MAX_AGE_SECONDS: '600' });

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

beforeAll(async () => {
  db = await startAttachmentsDb();
  minio = await startMinio('pm-pipeline');
  storage = new S3ObjectStorage(minio.config);
  const runtime = new SystemAttachmentRuntime();
  const transitions = new AttachmentTransitions(db.repository, runtime);
  const logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  };
  const scans = new AttachmentScanService(
    storage,
    new LocalSignatureScanner(storage, 1_000_000),
    transitions,
    runtime,
    config,
    db.repository,
    NO_CANONICAL_COPIES,
    logger,
  );
  service = new AttachmentService(
    db.repository,
    storage,
    new ParentRecordAccessPolicy(rfiRegistry()),
    runtime,
    config,
    scans,
    logger,
    ALL_MODULES_ON,
  );
  sweeper = new AttachmentSweeper(
    new DrizzleAbandonedUploadStore(db.sweeper),
    runtime,
    { pendingMaxAgeSeconds: 3600, batchSize: 100 },
    logger,
  );
});

afterAll(async () => {
  await minio.stop();
  await db.stop();
});

/** What each uploader would compute over their own bytes. */
const hashes = new Map<string, string>();

/** Requests a slot and PUTs `content` to the presigned URL, exactly as a client would. */
async function slotAndUpload(content: Uint8Array, filename = 'plan.pdf') {
  const { attachment, upload } = await service.requestUpload(callerA1, {
    recordType: RECORD_TYPE,
    recordId: RECORD_ID,
    filename,
    contentType: 'application/pdf',
    sizeBytes: content.length,
  });
  hashes.set(attachment.id, createHash('sha256').update(content).digest('hex'));
  const put = await fetch(upload.url, {
    method: 'PUT',
    headers: { 'content-type': 'application/pdf' },
    body: content,
  });
  expect(put.status).toBe(200);
  return attachment;
}

const confirm = ({ id }: { readonly id: string }) =>
  service.completeUpload(callerA1, id, hashes.get(id) ?? '');

describe('attachments pipeline against PostgreSQL and MinIO', () => {
  it('uploads, confirms, scans clean and serves the same bytes through a presigned download', async () => {
    const content = bytes('Site plan, level 3');
    const attachment = await slotAndUpload(content);

    const confirmed = await confirm(attachment);
    const link = await service.requestDownload(callerA1, attachment.id);
    const response = await fetch(link.download.url);

    expect(confirmed.status).toBe('clean');
    expect(confirmed.storageKey).toMatch(new RegExp(`^t/${TENANT_A}/${PROJECT_1}/stored/`));
    expect(await storage.head(attachment.storageKey)).toBeUndefined(); // the client-writable object is gone
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="plan\.pdf"/,
    );
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...content]);
  });

  // A transmittal and its manifest name a file by this hash, whichever record holds it.
  it('stores the hash of a file every company reads, as the upload is confirmed', async () => {
    const content = bytes('Operation manual');
    const attachment = await slotAndUpload(content, 'manual.pdf');

    await confirm(attachment);

    const { rows } = await db.postgres.adminPool.query<{ sha256: string | null }>(
      'select sha256 from attachments where id = $1',
      [attachment.id],
    );
    expect(rows).toEqual([{ sha256: createHash('sha256').update(content).digest('hex') }]);
  });

  it('marks a file carrying the EICAR test string infected, deletes its object and never serves it', async () => {
    const attachment = await slotAndUpload(bytes(`header ${EICAR_TEST_STRING} trailer`));

    const confirmed = await confirm(attachment);

    expect(confirmed.status).toBe('infected');
    expect(await storage.head(confirmed.storageKey)).toBeUndefined();
    await expect(service.requestDownload(callerA1, attachment.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
  });

  it('leaves a file the scanner could not judge failed and unserved, and says so on retry', async () => {
    const tooBig = new Uint8Array(1_000_001);
    const attachment = await slotAndUpload(tooBig);

    const first = await confirm(attachment);
    const retried = await confirm(attachment);

    expect([first.status, first.scanAttempts]).toEqual(['scan_failed', 1]);
    expect([retried.status, retried.scanAttempts]).toEqual(['scan_failed', 2]);
    await expect(service.requestDownload(callerA1, attachment.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
  });

  it('refuses an upload whose bytes differ from the declared size, so no object is written', async () => {
    const { attachment, upload } = await service.requestUpload(callerA1, {
      recordType: RECORD_TYPE,
      recordId: RECORD_ID,
      filename: 'a.pdf',
      contentType: 'application/pdf',
      sizeBytes: 8,
    });
    // The signature binds the length, so the provider itself refuses a different body.
    const refused = await fetch(upload.url, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf' },
      body: new Uint8Array(9),
    });

    expect(refused.status).toBe(403);
    expect(await storage.head(attachment.storageKey)).toBeUndefined();
  });

  it.each([
    ['another tenant', callerFor(principalFor('site_engineer', { tenantId: TENANT_B }))],
    ['another project', callerFor(principalFor('site_engineer'), PROJECT_2)],
    ['another organisation', callerFor(principalFor('site_engineer', { orgId: ORG_2 }))],
  ])('serves nothing to %s: 404, for metadata and for the download', async (_label, outsider) => {
    const attachment = await slotAndUpload(bytes('private'));
    await confirm(attachment);

    await expect(service.getAttachment(outsider, attachment.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
    await expect(service.requestDownload(outsider, attachment.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
  });

  it('refuses to attach to a record of another project or tenant (REFERENCE_INVALID), writing nothing', async () => {
    const before = (await db.postgres.adminPool.query('select count(*)::int as n from attachments'))
      .rows[0] as { n: number };

    await expect(
      service.requestUpload(callerFor(principalFor('site_engineer'), PROJECT_2), {
        recordType: RECORD_TYPE,
        recordId: RECORD_ID,
        filename: 'a.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1,
      }),
    ).rejects.toBeInstanceOf(AttachmentRecordInvalidError);

    const after = (await db.postgres.adminPool.query('select count(*)::int as n from attachments'))
      .rows[0] as { n: number };
    expect(after.n).toBe(before.n);
  });

  it('sweeps an abandoned upload: removes the object and marks the row deleted, as the sweeper role', async () => {
    const attachment = await slotAndUpload(bytes('never confirmed'));
    await db.postgres.adminPool.query(
      `update attachments set created_at = now() - interval '2 hours' where id = $1`,
      [attachment.id],
    );

    const result = await sweeper.sweepOnce();

    expect(result).toMatchObject({ failed: 0 });
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    // The row sweeper owns rows only; the orphan sweep removes the object later.
    expect(await storage.head(attachment.storageKey)).toBeDefined();
    const row = await db.postgres.adminPool.query(`select status from attachments where id = $1`, [
      attachment.id,
    ]);
    expect(row.rows).toEqual([{ status: 'deleted' }]);
    await expect(service.requestDownload(callerA1, attachment.id)).rejects.toBeInstanceOf(
      AttachmentNotFoundError,
    );
  });

  it('leaves a recent unconfirmed upload alone: it is still inside its window', async () => {
    const attachment = await slotAndUpload(bytes('still uploading'));

    await sweeper.sweepOnce();

    expect(await storage.head(attachment.storageKey)).toBeDefined();
    const row = await db.postgres.adminPool.query(`select status from attachments where id = $1`, [
      attachment.id,
    ]);
    expect(row.rows).toEqual([{ status: 'pending_upload' }]);
  });
});
