import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attachments } from '../src/platform/database/schema/index.js';
import {
  PROJECT_1,
  PROJECT_2,
  TENANT_A,
  TENANT_B,
  USER_1,
  USER_2,
} from './support/attachments-fixtures.js';
import { type AttachmentsDb, PROJECT_3, startAttachmentsDb } from './support/attachments-db.js';
import { failureMessage } from './support/tenant-isolation-harness.js';
import { findRlsViolations, REVIEWED_RLS_OPTIONS } from './support/rls-fitness.js';

let db: AttachmentsDb;
beforeAll(async () => {
  db = await startAttachmentsDb();
});
afterAll(async () => {
  await db.stop();
});

const scopeA1 = { tenantId: TENANT_A, projectId: PROJECT_1 };

describe('attachments: project scope (class WSH)', () => {
  it('stores and reads an attachment inside its own tenant and project', async () => {
    const row = await db.insert();

    const found = await db.repository.findById(scopeA1, row.id);

    expect(found).toMatchObject({
      id: row.id,
      tenantId: TENANT_A,
      projectId: PROJECT_1,
      status: 'pending_upload',
      rowVersion: 1,
      scanAttempts: 0,
      scannedAt: null,
      sizeBytes: 2048,
    });
  });

  it.each([
    ['another project of the same tenant', { tenantId: TENANT_A, projectId: PROJECT_2 }],
    ['another tenant', { tenantId: TENANT_B, projectId: PROJECT_3 }],
    ['another tenant that names the same project id', { tenantId: TENANT_B, projectId: PROJECT_1 }],
  ])('hides the row from %s, even when asked for by id', async (_label, scope) => {
    const row = await db.insert();

    expect(await db.repository.findById(scope, row.id)).toBeUndefined();
  });

  it('shows nothing to a transaction that binds a tenant but no project, or neither', async () => {
    await db.insert();

    const tenantOnly = await db.app.withTenant(TENANT_A, (tx) => tx.select().from(attachments));
    const neither = await db.app.client.select().from(attachments);

    expect(tenantOnly).toEqual([]);
    expect(neither).toEqual([]);
  });

  it('does not carry a project into the next transaction on a reused connection', async () => {
    await db.insert();
    await db.app.withScope({ tenantId: TENANT_A, projectId: PROJECT_1 }, (tx) =>
      tx.select().from(attachments),
    );

    expect(await db.app.client.select().from(attachments)).toEqual([]);
  });

  it('refuses to insert into another project than the one bound', async () => {
    const attempt = db.app.withScope({ tenantId: TENANT_A, projectId: PROJECT_1 }, (tx) =>
      tx.insert(attachments).values({
        tenantId: TENANT_A,
        projectId: PROJECT_2,
        recordType: 'site_query',
        recordId: PROJECT_1,
        uploadedBy: USER_1,
        originalFilename: 'x.pdf',
        declaredContentType: 'application/pdf',
        sizeBytes: 1,
        storageKey: 'k-smuggled',
      }),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
  });

  it('refuses to move a row to another project by updating project_id', async () => {
    const row = await db.insert();

    const attempt = db.app.withScope({ tenantId: TENANT_A, projectId: PROJECT_1 }, (tx) =>
      tx.update(attachments).set({ projectId: PROJECT_2 }).where(eq(attachments.id, row.id)),
    );

    expect(await failureMessage(attempt)).toMatch(/row-level security/i);
  });

  it('lets another project or tenant neither update nor delete the row', async () => {
    const row = await db.insert();

    const results = await Promise.all(
      [
        [TENANT_A, PROJECT_2],
        [TENANT_B, PROJECT_3],
      ].map(async ([tenantId, projectId]) => [
        await db.app.withScope({ tenantId: tenantId ?? '', projectId: projectId ?? '' }, (tx) =>
          tx
            .update(attachments)
            .set({ status: 'clean' })
            .where(eq(attachments.id, row.id))
            .returning(),
        ),
        await db.app.withScope({ tenantId: tenantId ?? '', projectId: projectId ?? '' }, (tx) =>
          tx.delete(attachments).where(eq(attachments.id, row.id)).returning(),
        ),
      ]),
    );

    expect(results.flat()).toEqual([[], [], [], []]);
    expect((await db.repository.findById(scopeA1, row.id))?.status).toBe('pending_upload');
  });

  it('refuses a project that belongs to another tenant (composite foreign key)', async () => {
    const attempt = db.insert({ tenantId: TENANT_A, projectId: PROJECT_3 });

    await expect(attempt).rejects.toThrow(/attachments_project_fk/);
  });

  it('refuses an uploader from another tenant (composite foreign key)', async () => {
    const attempt = db.insert({ uploadedBy: USER_2 });

    await expect(attempt).rejects.toThrow(/attachments_uploader_fk/);
  });
});

describe('attachments: state changes in the database', () => {
  it('moves the status, bumps the version and timestamps, counts a scan attempt and can switch the key', async () => {
    const row = await db.insert();
    const later = new Date('2026-12-07T10:05:00.000Z');

    const quarantined = await db.repository.transition({
      ...scopeA1,
      id: row.id,
      from: 'pending_upload',
      expectedRowVersion: 1,
      to: 'quarantined',
      storageKey: `t/${TENANT_A}/stored/${row.id}`,
      now: later,
    });
    const failed = await db.repository.transition({
      ...scopeA1,
      id: row.id,
      from: 'quarantined',
      expectedRowVersion: 2,
      to: 'scan_failed',
      countScanAttempt: true,
      now: later,
    });
    const retry = await db.repository.transition({
      ...scopeA1,
      id: row.id,
      from: 'scan_failed',
      expectedRowVersion: 3,
      to: 'quarantined',
      now: later,
    });
    const clean = await db.repository.transition({
      ...scopeA1,
      id: row.id,
      from: 'quarantined',
      expectedRowVersion: 4,
      to: 'clean',
      scannedAt: later,
      now: later,
    });

    expect(quarantined).toMatchObject({
      status: 'quarantined',
      rowVersion: 2,
      storageKey: `t/${TENANT_A}/stored/${row.id}`,
    });
    expect(failed).toMatchObject({ status: 'scan_failed', rowVersion: 3, scanAttempts: 1 });
    expect(retry).toMatchObject({ status: 'quarantined', rowVersion: 4, scanAttempts: 1 });
    expect(clean).toMatchObject({
      status: 'clean',
      rowVersion: 5,
      scanAttempts: 1,
      scannedAt: later,
    });
  });

  it('applies a change only once: a stale version or wrong status changes nothing', async () => {
    const row = await db.insert();
    const change = {
      ...scopeA1,
      id: row.id,
      from: 'pending_upload' as const,
      expectedRowVersion: 1,
      to: 'quarantined' as const,
      now: new Date(),
    };

    const first = await db.repository.transition(change);
    const replay = await db.repository.transition(change);
    const wrongStatus = await db.repository.transition({
      ...change,
      from: 'clean',
      expectedRowVersion: 2,
    });

    expect([first?.status, replay, wrongStatus]).toEqual(['quarantined', undefined, undefined]);
  });

  it.each(['infected', 'scan_failed'])('accepts the %s status', async (status) => {
    await expect(db.insert({ status: status as 'infected' })).resolves.toBeDefined();
  });

  it.each([
    ['an unknown status', 'status', "'archived'"],
    ['a negative scan counter', 'scan_attempts', '-1'],
    ['a zero size', 'size_bytes', '0'],
    ['a record type with capitals', 'record_type', "'RFI'"],
  ])('the database refuses %s', async (_label, column, value) => {
    const row = await db.insert();

    const attempt = db.postgres.adminPool.query(
      `update attachments set ${column} = ${value} where id = $1`,
      [row.id],
    );

    await expect(attempt).rejects.toThrow(/check constraint/i);
  });
});

describe('attachments: row-level security fitness', () => {
  it('passes the catalogue-wide fitness function with the reviewed options', async () => {
    expect(await findRlsViolations(db.postgres.adminPool, REVIEWED_RLS_OPTIONS)).toEqual([]);
  });

  it('has one permissive tenant_project_scope policy for pm_app, with forced RLS', async () => {
    const policies = await db.postgres.adminPool.query<{
      policyname: string;
      roles: string[];
      permissive: string;
      cmd: string;
    }>(
      `select policyname, roles::text[] as roles, permissive, cmd from pg_policies
        where tablename = 'attachments' and 'pm_app' = any (roles::text[])`,
    );
    const forced = await db.postgres.adminPool.query<{ relforcerowsecurity: boolean }>(
      `select relforcerowsecurity from pg_class where relname = 'attachments'`,
    );

    expect(policies.rows).toEqual([
      {
        policyname: 'tenant_project_scope',
        roles: ['pm_app'],
        permissive: 'PERMISSIVE',
        cmd: 'ALL',
      },
    ]);
    expect(forced.rows).toEqual([{ relforcerowsecurity: true }]);
  });
});
