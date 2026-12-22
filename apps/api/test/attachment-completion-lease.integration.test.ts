import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DrizzleAttachmentRepository } from '../src/modules/attachments/attachment.repository.js';
import { tenants, users } from '../src/platform/database/schema/index.js';
import { RECORD_ID, TENANT_A, TENANT_B, USER_1 } from './support/attachments-fixtures.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

const ATTACHMENT_ID = '00000000-0000-4000-8000-000000000001';
const NEW = {
  id: ATTACHMENT_ID,
  tenantId: TENANT_A,
  recordType: 'rfi',
  recordId: RECORD_ID,
  uploadedBy: USER_1,
  originalFilename: 'plan.pdf',
  declaredContentType: 'application/pdf',
  sizeBytes: 2048,
  status: 'pending_upload' as const,
  storageKey: `pending/${TENANT_A}/${ATTACHMENT_ID}`,
  createdAt: new Date('2026-12-07T10:00:00.000Z'),
};

let postgres: MigratedPostgres;
let repository: DrizzleAttachmentRepository;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await drizzle(postgres.adminPool).insert(tenants).values({ id: TENANT_A, name: 'Tenant A' });
  await drizzle(postgres.adminPool)
    .insert(users)
    .values({ id: USER_1, tenantId: TENANT_A, displayName: 'Uploader A' });
  repository = new DrizzleAttachmentRepository(postgres.createAppDatabase(1));
});

afterAll(async () => {
  await postgres.stop();
});

describe('the completion lease in the database', () => {
  it('gives the completion lease to one holder until it is released or runs out', async () => {
    const row = await repository.insert(NEW, new Date());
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
});
