import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AttachmentNotFoundError } from '../src/modules/attachments/attachment.errors.js';
import { DrizzleAttachmentRepository } from '../src/modules/attachments/attachment.repository.js';
import type { NewAttachment } from '../src/modules/attachments/attachment.repository.js';
import { SystemAttachmentRuntime } from '../src/modules/attachments/attachment.runtime.js';
import { AttachmentService } from '../src/modules/attachments/attachment.service.js';
import { type Database } from '../src/platform/database/database.js';
import { attachments, tenants, users } from '../src/platform/database/schema/index.js';
import { InMemoryObjectStorage } from '../src/platform/storage/index.js';
import {
  callerA1,
  UPLOADED_SHA256,
  RECORD_ID,
  StubPolicy,
  TENANT_A,
  TENANT_B,
  testConfig,
  USER_1,
  USER_2,
} from './support/attachments-fixtures.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { failureMessage } from './support/tenant-isolation-harness.js';

let postgres: MigratedPostgres;
let database: Database;
let repository: DrizzleAttachmentRepository;

let nextId = 0;
function newAttachment(overrides: Partial<NewAttachment> = {}): NewAttachment {
  nextId += 1;
  const id = `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`;
  return {
    id,
    tenantId: TENANT_A,
    recordType: 'rfi',
    recordId: RECORD_ID,
    uploadedBy: USER_1,
    originalFilename: 'plan.pdf',
    declaredContentType: 'application/pdf',
    sizeBytes: 2048,
    status: 'pending_upload',
    storageKey: `pending/${overrides.tenantId ?? TENANT_A}/${id}`,
    createdAt: new Date('2026-12-07T10:00:00.000Z'),
    ...overrides,
  };
}

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await drizzle(postgres.adminPool)
    .insert(tenants)
    .values([
      { id: TENANT_A, name: 'Tenant A' },
      { id: TENANT_B, name: 'Tenant B' },
    ]);
  // Uploaders are users of the attachment's own tenant (composite foreign key).
  await drizzle(postgres.adminPool)
    .insert(users)
    .values([
      { id: USER_1, tenantId: TENANT_A, displayName: 'Uploader A' },
      { id: USER_2, tenantId: TENANT_B, displayName: 'Uploader B' },
    ]);
  // One connection: any leaked tenant setting would show up in the next query.
  database = postgres.createAppDatabase(1);
  repository = new DrizzleAttachmentRepository(database);
});

afterAll(async () => {
  await postgres.stop();
});

describe('attachments table: tenant isolation', () => {
  it('stores and reads an attachment inside its own tenant', async () => {
    const stored = await repository.insert(newAttachment(), new Date('2026-12-07T10:00:00.000Z'));

    const found = await repository.findById(TENANT_A, stored.id);

    expect(found).toMatchObject({
      id: stored.id,
      tenantId: TENANT_A,
      status: 'pending_upload',
      rowVersion: 1,
    });
    expect(found?.sizeBytes).toBe(2048);
    expect(found?.createdAt).toEqual(new Date('2026-12-07T10:00:00.000Z'));
  });

  it('hides another tenant attachment even when asked for by id', async () => {
    const stored = await repository.insert(newAttachment(), new Date());

    expect(await repository.findById(TENANT_B, stored.id)).toBeUndefined();
    const rows = await database.withTenant(TENANT_B, (tx) =>
      tx.select().from(attachments).where(eq(attachments.id, stored.id)),
    );
    expect(rows).toEqual([]);
  });

  it('a query without tenant context sees no attachments', async () => {
    await repository.insert(newAttachment(), new Date());

    expect(await database.client.select().from(attachments)).toEqual([]);
  });

  it('refuses to insert an attachment for another tenant', async () => {
    const attempt = database.withTenant(TENANT_B, (tx) =>
      tx.insert(attachments).values({ ...newAttachment(), tenantId: TENANT_A }),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
  });

  it('another tenant can neither update nor delete the row', async () => {
    const stored = await repository.insert(newAttachment(), new Date());

    const updated = await database.withTenant(TENANT_B, (tx) =>
      tx
        .update(attachments)
        .set({ status: 'clean' })
        .where(eq(attachments.id, stored.id))
        .returning(),
    );
    const deleted = await database.withTenant(TENANT_B, (tx) =>
      tx.delete(attachments).where(eq(attachments.id, stored.id)).returning(),
    );
    const moved = await repository.transition({
      tenantId: TENANT_B,
      id: stored.id,
      from: 'pending_upload',
      expectedRowVersion: 1,
      to: 'quarantined',
      now: new Date(),
    });

    expect([updated, deleted, moved]).toEqual([[], [], undefined]);
    expect((await repository.findById(TENANT_A, stored.id))?.status).toBe('pending_upload');
  });

  // The catalogue-wide fitness function (tenant-isolation.rls-fitness) covers this table too.
  it('has one forced tenant_isolation policy', async () => {
    const { rows } = await postgres.adminPool.query<{ policyname: string }>(
      `select policyname from pg_policies where tablename = 'attachments'`,
    );
    expect(rows).toEqual([{ policyname: 'tenant_isolation' }]);
    const forced = await postgres.adminPool.query<{ relforcerowsecurity: boolean }>(
      `select relforcerowsecurity from pg_class where relname = 'attachments'`,
    );
    expect(forced.rows).toEqual([{ relforcerowsecurity: true }]);
  });
});

describe('attachments table: state changes', () => {
  it('moves the status, bumps the version and the timestamp, and can switch the storage key', async () => {
    const stored = await repository.insert(newAttachment(), new Date('2026-12-07T10:00:00.000Z'));
    const later = new Date('2026-12-07T10:05:00.000Z');

    const moved = await repository.transition({
      tenantId: TENANT_A,
      id: stored.id,
      from: 'pending_upload',
      expectedRowVersion: 1,
      to: 'quarantined',
      storageKey: `t/${TENANT_A}/stored/${stored.id}`,
      now: later,
    });

    expect(moved).toMatchObject({
      status: 'quarantined',
      rowVersion: 2,
      updatedAt: later,
      storageKey: `t/${TENANT_A}/stored/${stored.id}`,
    });
  });

  it('applies a change only once: a stale version or wrong status changes nothing', async () => {
    const stored = await repository.insert(newAttachment(), new Date());
    const change = {
      tenantId: TENANT_A,
      id: stored.id,
      from: 'pending_upload' as const,
      expectedRowVersion: 1,
      to: 'quarantined' as const,
      now: new Date(),
    };

    const first = await repository.transition(change);
    const replay = await repository.transition(change);
    const wrongStatus = await repository.transition({
      ...change,
      from: 'clean',
      expectedRowVersion: 2,
    });

    expect(first?.status).toBe('quarantined');
    expect(replay).toBeUndefined();
    expect(wrongStatus).toBeUndefined();
    expect((await repository.findById(TENANT_A, stored.id))?.rowVersion).toBe(2);
  });

  it('lets a same-status change fence off a change that has not applied yet', async () => {
    const stored = await repository.insert(newAttachment(), new Date());
    const from = {
      tenantId: TENANT_A,
      id: stored.id,
      from: 'pending_upload' as const,
      expectedRowVersion: 1,
      now: new Date(),
    };

    const fence = await repository.transition({ ...from, to: 'pending_upload' });
    const late = await repository.transition({ ...from, to: 'quarantined' });

    expect(fence).toMatchObject({ status: 'pending_upload', rowVersion: 2 });
    expect(late).toBeUndefined();
  });

  it.each([
    ['an unknown status', { status: 'archived' }],
    ['a record type with capitals', { record_type: 'RFI' }],
    ['an empty filename', { original_filename: '' }],
    ['a 256-character filename', { original_filename: 'x'.repeat(256) }],
    ['a zero size', { size_bytes: 0 }],
    ['a zero row version', { row_version: 0 }],
  ])('the database refuses %s', async (_label, patch) => {
    const row = {
      tenant_id: TENANT_A,
      record_type: 'rfi',
      record_id: RECORD_ID,
      uploaded_by: USER_1,
      original_filename: 'plan.pdf',
      declared_content_type: 'application/pdf',
      size_bytes: 10,
      status: 'pending_upload',
      storage_key: `pending/${TENANT_A}/${crypto.randomUUID()}`,
      row_version: 1,
      ...patch,
    };

    const attempt = postgres.adminPool.query(
      `insert into attachments (${Object.keys(row).join(', ')})
       values (${Object.keys(row)
         .map((_key, index) => `$${String(index + 1)}`)
         .join(', ')})`,
      Object.values(row),
    );

    await expect(attempt).rejects.toThrow(/check constraint/i);
  });

  it('keeps storage keys unique across the whole table', async () => {
    const first = await repository.insert(newAttachment(), new Date());

    const attempt = repository.insert(newAttachment({ storageKey: first.storageKey }), new Date());

    await expect(attempt).rejects.toThrow();
  });

  it('refuses an uploader from another tenant (composite foreign key)', async () => {
    const attempt = repository.insert(newAttachment({ uploadedBy: USER_2 }), new Date());

    expect(await failureMessage(attempt)).toMatch(/attachments_uploader_fk/);
  });

  it('refuses an attachment for an unknown tenant', async () => {
    const attempt = postgres.adminPool.query(
      `insert into attachments (tenant_id, record_type, record_id, uploaded_by, original_filename,
         declared_content_type, size_bytes, storage_key)
       values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'rfi', $1, $2, 'a.pdf', 'application/pdf', 1, 'k-orphan')`,
      [RECORD_ID, USER_1],
    );

    await expect(attempt).rejects.toThrow(/foreign key/i);
  });
});

describe('attachment service against the real database', () => {
  it('lets only one of two overlapping confirmations record its copy', async () => {
    const storage = new InMemoryObjectStorage();
    const service = new AttachmentService(
      repository,
      storage,
      new StubPolicy(),
      new SystemAttachmentRuntime(),
      testConfig(),
      { info: vi.fn(), warn: vi.fn() },
    );
    const { attachment } = await service.requestUpload(callerA1, {
      recordType: 'rfi',
      recordId: RECORD_ID,
      filename: 'Site plan.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    });
    storage.simulateUpload(attachment.storageKey, 2048, 'application/pdf');

    const complete = () => service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);
    // Try the second while the first is still hashing, so the outcome does not depend on timing.
    const realDigest = storage.digest.bind(storage);
    let second: unknown;
    vi.spyOn(storage, 'digest').mockImplementationOnce(async (input) => {
      second = await complete().catch((error: unknown) => error);
      return realDigest(input);
    });
    const done = await complete();

    expect(second).toMatchObject({ status: 429 });
    expect(await complete()).toEqual(done);
    expect(done).toMatchObject({ status: 'quarantined', rowVersion: 3 });
    expect(storage.keys()).toEqual([done.storageKey]);
  });

  it('gives the completion lease to one holder until it is released or runs out', async () => {
    const row = await repository.insert(newAttachment(), new Date());
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 10, minute));
    const claim = (expectedRowVersion: number, now: number) =>
      repository.claimCompletion({
        tenantId: row.tenantId,
        id: row.id,
        expectedRowVersion,
        now: at(now),
        leaseUntil: at(now + 5),
      });
    const release = (leaseUntil: Date, tenantId = row.tenantId) =>
      repository.releaseCompletion({ tenantId, id: row.id, leaseUntil });

    expect(await claim(1, 0)).toMatchObject({ rowVersion: 2, completionLeaseUntil: at(5) });
    expect(await claim(2, 1)).toBeUndefined();
    await release(at(4));
    await release(at(5), TENANT_B);
    expect(await claim(2, 1)).toBeUndefined();
    await release(at(5));
    expect(await claim(2, 1)).toMatchObject({ rowVersion: 3 });
    expect(await claim(3, 6)).toMatchObject({ rowVersion: 4 });
  });

  it('runs upload, confirmation and a cross-tenant lookup through row-level security', async () => {
    const storage = new InMemoryObjectStorage();
    const policy = new StubPolicy();
    const service = new AttachmentService(
      repository,
      storage,
      policy,
      new SystemAttachmentRuntime(),
      testConfig({ DEPLOYMENT_PROFILE: 'local' }),
      { info: vi.fn(), warn: vi.fn() },
    );
    const { attachment } = await service.requestUpload(callerA1, {
      recordType: 'rfi',
      recordId: RECORD_ID,
      filename: 'Site plan.pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
    });
    storage.simulateUpload(attachment.storageKey, 2048, 'application/pdf');

    const quarantined = await service.completeUpload(callerA1, attachment.id, UPLOADED_SHA256);
    const clean = await service.markCleanForLocalDevelopment(callerA1, attachment.id);
    const link = await service.requestDownload(callerA1, attachment.id);

    expect([quarantined.status, clean.status]).toEqual(['quarantined', 'clean']);
    expect(link.filename).toBe('Site plan.pdf');
    await expect(
      service.getAttachment({ tenantId: TENANT_B, userId: USER_2 }, attachment.id),
    ).rejects.toBeInstanceOf(AttachmentNotFoundError);
  });
});
