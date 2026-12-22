import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DrizzleAbandonedUploadStore } from '../src/modules/attachments/sweeper/abandoned-upload.store.js';
import {
  PROJECT_1,
  PROJECT_2,
  TENANT_A,
  TENANT_B,
  USER_1,
} from './support/attachments-fixtures.js';
import { type AttachmentsDb, PROJECT_3, startAttachmentsDb } from './support/attachments-db.js';
import { failureMessage } from './support/tenant-isolation-harness.js';
import { attachments } from '../src/platform/database/schema/index.js';

let db: AttachmentsDb;
let store: DrizzleAbandonedUploadStore;
beforeAll(async () => {
  db = await startAttachmentsDb();
  store = new DrizzleAbandonedUploadStore(db.sweeper);
});
afterAll(async () => {
  await db.stop();
});

const OLD = new Date('2026-12-01T00:00:00.000Z');
const NOW = new Date('2026-12-07T12:00:00.000Z');
const CUTOFF = new Date('2026-12-06T12:00:00.000Z');

describe('the sweeper role (pm_attachment_sweeper)', () => {
  it('is not a superuser and cannot bypass row-level security', async () => {
    const role = await db.postgres.adminPool.query(
      `select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = 'pm_attachment_sweeper'`,
    );

    expect(role.rows).toEqual([
      { rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false },
    ]);
  });

  it('holds privileges on the two attachment tables only, and only the eight columns it needs', async () => {
    const tables = await db.postgres.adminPool.query<{ table_name: string }>(
      `select distinct table_name from information_schema.column_privileges
        where grantee = 'pm_attachment_sweeper' and table_schema = 'public' order by 1`,
    );
    const select = await db.postgres.adminPool.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
        where grantee = 'pm_attachment_sweeper' and table_name = 'attachments' and privilege_type = 'SELECT' order by 1`,
    );
    const update = await db.postgres.adminPool.query<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
        where grantee = 'pm_attachment_sweeper' and table_name = 'attachments' and privilege_type = 'UPDATE' order by 1`,
    );

    expect(tables.rows).toEqual([{ table_name: 'attachments' }, { table_name: 'grt_attachments' }]);
    expect(select.rows.map((row) => row.column_name)).toEqual([
      'completion_lease_until',
      'created_at',
      'id',
      'project_id',
      'row_version',
      'status',
      'storage_key',
      'tenant_id',
    ]);
    expect(update.rows.map((row) => row.column_name)).toEqual([
      'row_version',
      'status',
      'updated_at',
    ]);
  });

  it.each([
    ['read a filename', 'select original_filename from attachments'],
    ['read a content type', 'select declared_content_type from attachments'],
    ['read the whole row', 'select * from attachments'],
    ['insert', `insert into attachments (id) values (gen_random_uuid())`],
    ['delete', 'delete from attachments'],
    ['rewrite a storage key', `update attachments set storage_key = 'x'`],
    ['read another table', 'select * from projects'],
  ])('cannot %s', async (_label, statement) => {
    await db.insert();

    const attempt = db.sweeper.client.execute(statement);

    expect(await failureMessage(attempt)).toMatch(/permission denied/i);
  });
});

describe('the abandoned-upload store, as the sweeper role', () => {
  it('finds abandoned pending uploads of every tenant, oldest first, and nothing else', async () => {
    const a = await db.insert({ createdAt: OLD, projectId: PROJECT_1 });
    const b = await db.insert({
      createdAt: new Date('2026-12-02T00:00:00.000Z'),
      projectId: PROJECT_2,
    });
    const other = await db.insert({ createdAt: OLD, tenantId: TENANT_B, projectId: PROJECT_3 });
    await db.insert({ createdAt: OLD, status: 'clean' });
    await db.insert({ createdAt: OLD, status: 'quarantined' });
    await db.insert({ createdAt: new Date('2026-12-07T11:00:00.000Z') }); // recent: still in its window

    const found = await store.findAbandoned(CUTOFF, NOW, 100);
    const ids = found.map((upload) => upload.id);

    expect(ids).toEqual(expect.arrayContaining([a.id, b.id, other.id]));
    expect(found.every((upload) => [TENANT_A, TENANT_B].includes(upload.tenantId))).toBe(true);
    expect(found.some((upload) => upload.tenantId === TENANT_B)).toBe(true);
    const all = await db.postgres.adminPool.query(
      `select count(*)::int as n from attachments where status = 'pending_upload' and created_at < $1`,
      [CUTOFF],
    );
    expect(found).toHaveLength((all.rows[0] as { n: number }).n);
    expect(found.map((upload) => upload.id).indexOf(a.id)).toBeLessThan(
      found.map((upload) => upload.id).indexOf(b.id),
    );
  });

  it('leaves an upload whose completion holds a live lease, and takes it once the lease ran out', async () => {
    const running = await db.insert({ createdAt: OLD });
    const died = await db.insert({ createdAt: OLD });
    const lease = `update attachments set completion_lease_until = $2 where id = $1`;
    await db.postgres.adminPool.query(lease, [running.id, new Date(NOW.getTime() + 60_000)]);
    await db.postgres.adminPool.query(lease, [died.id, new Date(NOW.getTime() - 60_000)]);

    const ids = (await store.findAbandoned(CUTOFF, NOW, 1000)).map((upload) => upload.id);

    expect(ids).toContain(died.id);
    expect(ids).not.toContain(running.id);
  });

  it('respects the batch size', async () => {
    await db.insert({ createdAt: OLD });
    await db.insert({ createdAt: OLD });

    expect(await store.findAbandoned(CUTOFF, NOW, 1)).toHaveLength(1);
  });

  it('marks a pending row deleted, bumping its version, and then no longer finds it', async () => {
    const row = await db.insert({ createdAt: OLD });
    const [upload] = (await store.findAbandoned(CUTOFF, NOW, 1000)).filter(
      (candidate) => candidate.id === row.id,
    );
    expect(upload).toBeDefined();
    if (upload === undefined) return;

    expect(await store.markDeleted(upload, NOW)).toBe(true);

    const after = await db.postgres.adminPool.query(
      `select status, row_version, updated_at from attachments where id = $1`,
      [row.id],
    );
    expect(after.rows).toEqual([{ status: 'deleted', row_version: 2, updated_at: NOW }]);
    expect(
      (await store.findAbandoned(CUTOFF, NOW, 1000)).some((candidate) => candidate.id === row.id),
    ).toBe(false);
  });

  it('leaves a row alone when the client confirmed it in time (the version moved on)', async () => {
    const row = await db.insert({ createdAt: OLD });
    const [upload] = (await store.findAbandoned(CUTOFF, NOW, 1000)).filter(
      (candidate) => candidate.id === row.id,
    );
    if (upload === undefined) throw new Error('the abandoned upload should have been found');
    await db.postgres.adminPool.query(
      `update attachments set status = 'quarantined', row_version = 2 where id = $1`,
      [row.id],
    );

    expect(await store.markDeleted(upload, NOW)).toBe(false);

    const after = await db.postgres.adminPool.query(
      `select status from attachments where id = $1`,
      [row.id],
    );
    expect(after.rows).toEqual([{ status: 'quarantined' }]);
  });

  it('leaves a row alone when a completion claimed it between the find and the mark', async () => {
    const row = await db.insert({ createdAt: OLD });
    const [upload] = (await store.findAbandoned(CUTOFF, NOW, 1000)).filter(
      (candidate) => candidate.id === row.id,
    );
    if (upload === undefined) throw new Error('the abandoned upload should have been found');
    // A claim keeps the row pending and moves only its version on.
    await db.postgres.adminPool.query(`update attachments set row_version = 2 where id = $1`, [
      row.id,
    ]);

    expect(await store.markDeleted(upload, NOW)).toBe(false);

    const after = await db.postgres.adminPool.query(
      `select status from attachments where id = $1`,
      [row.id],
    );
    expect(after.rows).toEqual([{ status: 'pending_upload' }]);
  });

  it('cannot even read a confirmed upload: its policy shows only what it may close', async () => {
    const clean = await db.insert({ createdAt: OLD, status: 'clean' });
    const quarantined = await db.insert({ createdAt: OLD, status: 'quarantined' });
    const pending = await db.insert({ createdAt: OLD });

    const seen = await db.sweeper.client.select({ id: attachments.id }).from(attachments);

    const ids = seen.map((row) => row.id);
    expect(ids).toContain(pending.id);
    expect(ids).not.toContain(clean.id);
    expect(ids).not.toContain(quarantined.id);
  });

  it('cannot touch a row that is not pending, even with the right id and version', async () => {
    const row = await db.insert({ createdAt: OLD, status: 'clean' });

    const changed = await store.markDeleted(
      {
        id: row.id,
        tenantId: TENANT_A,
        projectId: PROJECT_1,
        storageKey: row.storageKey,
        rowVersion: 1,
        table: 'attachments',
      },
      NOW,
    );

    expect(changed).toBe(false);
    expect(
      (await db.postgres.adminPool.query(`select status from attachments where id = $1`, [row.id]))
        .rows,
    ).toEqual([{ status: 'clean' }]);
  });

  it('shares no connection state with the API role: the app role sees none of these rows without a scope', async () => {
    await db.insert({ createdAt: OLD });

    expect(await db.app.client.select().from(attachments)).toEqual([]);
  });
});

describe('grant-protected uploads, as the sweeper role', () => {
  it('finds an abandoned one and closes it, never touching the other table', async () => {
    const id = '99999999-9999-4999-8999-999999999999';
    await db.postgres.adminPool.query(
      `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
         uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key, created_at)
       values ($1, $2, $3, 'sample_note', $1, $4, $1, 'plan.pdf', 'application/pdf', 10, 'k/protected-grt', $5)`,
      [id, TENANT_A, PROJECT_1, USER_1, OLD],
    );

    const found = (await store.findAbandoned(CUTOFF, NOW, 100)).find((upload) => upload.id === id);

    expect(found).toMatchObject({ table: 'grt_attachments', storageKey: 'k/protected-grt' });
    if (found === undefined) throw new Error('not found');
    expect(await store.markDeleted(found, NOW)).toBe(true);
    const { rows } = await db.postgres.adminPool.query(
      `select status from grt_attachments where id = $1`,
      [id],
    );
    expect(rows).toEqual([{ status: 'deleted' }]);
  });
});
