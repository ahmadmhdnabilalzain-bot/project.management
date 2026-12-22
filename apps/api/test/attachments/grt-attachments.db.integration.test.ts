import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/platform/database/database.js';
import {
  ATTACHMENT_STATUSES,
  type AttachmentStatus,
} from '../../src/platform/database/schema/index.js';
import { canTransition } from '../../src/modules/attachments/attachment-status.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';

// What the database guarantees about files on grant-protected records (migration P-GRTA),
// whatever the service does. The parent here is the fixture's sample note.

let fixture: GrantsFixture;
let sweeper: Database;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  sweeper = fixture.postgres.createSweeperDatabase(1);
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Uploader')`,
    [IDS.user, IDS.tenantA],
  );
});

afterAll(async () => {
  await fixture.stop();
});

const sqlState = (code: string) => ({ cause: { code } });
const RLS = sqlState('42501');

async function note(owner: string = IDS.contractor): Promise<string> {
  const id = newId();
  await fixture.createNote(owner, id);
  return id;
}

const share = (noteId: string, org: string) =>
  fixture.asParty(IDS.contractor, (tx) =>
    tx.execute(
      sql`select pm_grants.grant_record_access(${SAMPLE_RECORD_TYPE}::text, ${noteId}::uuid, ${org}::uuid, 'reviewer'::text)`,
    ),
  );

interface FileInput {
  readonly as?: string;
  readonly uploadedOrg?: string;
  readonly status?: AttachmentStatus;
  readonly origin?: string;
  readonly sha256?: string | null;
  readonly scanned?: boolean;
  readonly systemWriter?: string;
  readonly recordType?: string;
}

async function addFile(recordId: string, input: FileInput = {}): Promise<string> {
  const id = newId();
  const as = input.as ?? IDS.contractor;
  await fixture.asParty(as, async (tx) => {
    if (input.systemWriter !== undefined) {
      await tx.execute(sql`select set_config('app.system_writer', ${input.systemWriter}, true)`);
    }
    await tx.execute(sql`
      insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
        uploaded_org_id, origin, original_filename, declared_content_type, size_bytes, status,
        storage_key, sha256, scanned_at)
      values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${input.recordType ?? SAMPLE_RECORD_TYPE},
        ${recordId}, ${IDS.user}, ${input.uploadedOrg ?? as}, ${input.origin ?? 'uploaded'},
        'plan.pdf', 'application/pdf', 10, ${input.status ?? 'pending_upload'}, ${`k/protected-${id}`},
        ${input.sha256 ?? null}, ${input.scanned === true ? sql`now()` : sql`null`})
    `);
  });
  return id;
}

const visibleFiles = (
  org: string,
  recordId: string,
  scope?: { tenantId?: string; projectId?: string },
) =>
  fixture.asParty(
    org,
    async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`select id from grt_attachments where record_id = ${recordId}`,
      );
      return rows.map((row) => row.id);
    },
    scope,
  );

const update = (org: string, id: string, set: ReturnType<typeof sql>) =>
  fixture.asParty(org, async (tx) => {
    const result = await tx.execute(sql`update grt_attachments set ${set} where id = ${id}`);
    return result.rowCount;
  });

describe('who sees a file', () => {
  it('is whoever holds a grant on the record it belongs to, and nobody else', async () => {
    const record = await note();
    const file = await addFile(record);

    expect(await visibleFiles(IDS.contractor, record)).toEqual([file]);
    expect(await visibleFiles(IDS.consultant, record)).toEqual([]);
    expect(await visibleFiles(IDS.outsider, record)).toEqual([]);

    await share(record, IDS.consultant);
    expect(await visibleFiles(IDS.consultant, record)).toEqual([file]);
  });

  it('stops when the grant on the record is revoked', async () => {
    const record = await note();
    await addFile(record);
    await share(record, IDS.consultant);

    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(
        sql`select pm_grants.revoke_record_access(${SAMPLE_RECORD_TYPE}::text, ${record}::uuid, ${IDS.consultant}::uuid)`,
      ),
    );

    expect(await visibleFiles(IDS.consultant, record)).toEqual([]);
  });

  it('is never someone on another project', async () => {
    const record = await note();
    await addFile(record);

    expect(await visibleFiles(IDS.contractor, record, { projectId: IDS.projectA2 })).toEqual([]);
  });

  it('does not follow a grant on a record of another type with the same id', async () => {
    const record = await note();

    await expect(addFile(record, { recordType: 'other_record' })).rejects.toMatchObject(RLS);
  });
});

describe('who adds and changes a file', () => {
  it('refuses a company with no grant on the record', async () => {
    const record = await note();

    await expect(addFile(record, { as: IDS.consultant })).rejects.toMatchObject(RLS);
  });

  it('refuses a file uploaded in the name of another company', async () => {
    const record = await note();

    await expect(addFile(record, { uploadedOrg: IDS.consultant })).rejects.toMatchObject(RLS);
  });

  it('lets only the uploading company change its row, even one that can read it', async () => {
    const record = await note();
    const file = await addFile(record);
    await share(record, IDS.consultant);

    await expect(update(IDS.consultant, file, sql`status = 'deleted'`)).rejects.toMatchObject(RLS);
    expect(await update(IDS.contractor, file, sql`status = 'deleted'`)).toBe(1);
  });

  it('allows no delete at all', async () => {
    const record = await note();
    const file = await addFile(record);

    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(sql`delete from grt_attachments where id = ${file}`),
      ),
    ).rejects.toMatchObject(RLS);
  });
});

describe('what never changes after the insert', () => {
  it.each([
    ['record_id', sql`record_id = ${IDS.tenantB}`],
    ['record_type', sql`record_type = 'other_record'`],
    ['uploaded_org_id', sql`uploaded_org_id = ${IDS.consultant}`],
    ['origin', sql`origin = 'generated'`],
    ['original_filename', sql`original_filename = 'other.pdf'`],
    ['declared_content_type', sql`declared_content_type = 'image/png'`],
    ['size_bytes', sql`size_bytes = 11`],
  ])('%s', async (_column, set) => {
    const file = await addFile(await note());

    await expect(update(IDS.contractor, file, set)).rejects.toMatchObject(sqlState('AT001'));
  });

  it.each([
    ['the stored key', 'storage_key'],
    ['the hash', 'sha256'],
  ])('does not set %s while the upload stays pending', async (_what, column) => {
    const file = await addFile(await note());

    await expect(
      update(IDS.contractor, file, sql`${sql.identifier(column)} = ${'c'.repeat(64)}`),
    ).rejects.toMatchObject(sqlState('AT001'));
  });

  it('requires the mark of a protected file on its storage key', async () => {
    const file = await addFile(await note());

    await expect(
      update(
        IDS.contractor,
        file,
        sql`status = 'quarantined', storage_key = ${`s/${file}`}, sha256 = ${'a'.repeat(64)}`,
      ),
    ).rejects.toMatchObject(sqlState('23514'));
  });

  it.each(['quarantined'] as const)('requires a hash to become %s', async (status) => {
    const file = await addFile(await note());

    await expect(update(IDS.contractor, file, sql`status = ${status}`)).rejects.toMatchObject(
      sqlState('23514'),
    );
  });

  it('keeps the stored key and hash once the upload has left pending', async () => {
    const file = await addFile(await note());
    expect(
      await update(
        IDS.contractor,
        file,
        sql`status = 'quarantined', storage_key = ${`s/protected-${file}`}, sha256 = ${'a'.repeat(64)}`,
      ),
    ).toBe(1);

    for (const set of [
      sql`storage_key = ${`x/protected-${file}`}`,
      sql`sha256 = ${'b'.repeat(64)}`,
    ]) {
      await expect(update(IDS.contractor, file, set)).rejects.toMatchObject(sqlState('AT001'));
    }
  });
});

/** The legal path from a new upload to each status. */
const PATH: Record<AttachmentStatus, AttachmentStatus[]> = {
  pending_upload: [],
  quarantined: ['quarantined'],
  clean: ['quarantined', 'clean'],
  infected: ['quarantined', 'infected'],
  scan_failed: ['quarantined', 'scan_failed'],
  rejected: ['rejected'],
  deleted: ['deleted'],
};

describe('the status of a file', () => {
  const pairs = ATTACHMENT_STATUSES.flatMap((from) =>
    ATTACHMENT_STATUSES.filter((to) => to !== from).map((to) => [from, to] as const),
  );

  it.each(pairs)('from %s to %s moves only as ADR-0007 allows', async (from, to) => {
    const file = await addFile(await note());
    // The hash is set as the upload leaves pending, and only then.
    const step = (current: AttachmentStatus, next: AttachmentStatus) =>
      update(
        IDS.contractor,
        file,
        current === 'pending_upload' && next === 'quarantined'
          ? sql`status = ${next}, sha256 = ${'a'.repeat(64)}`
          : sql`status = ${next}`,
      );
    let current: AttachmentStatus = 'pending_upload';
    for (const next of PATH[from]) {
      await step(current, next);
      current = next;
    }

    const move = step(current, to);

    if (canTransition(from, to)) {
      expect(await move).toBe(1);
    } else {
      await expect(move).rejects.toMatchObject(sqlState('AT002'));
    }
  });
});

describe('a generated file', () => {
  const generated = {
    origin: 'generated',
    status: 'clean',
    sha256: 'a'.repeat(64),
    systemWriter: 'file_generator',
  } as const;

  it('is inserted finished by the worker', async () => {
    const record = await note();
    const file = await addFile(record, generated);

    expect(await visibleFiles(IDS.contractor, record)).toEqual([file]);
  });

  it.each([
    ['without the worker setting', { ...generated, systemWriter: '' }],
    ['unfinished', { ...generated, status: 'pending_upload' as const }],
    ['without a hash', { ...generated, sha256: null }],
  ])('is refused %s', async (_why, input) => {
    await expect(addFile(await note(), input)).rejects.toMatchObject(sqlState('AT003'));
  });

  it('needs more than the setting: a grant on the parent, for the company the job acts for', async () => {
    const record = await note();

    await expect(addFile(record, { ...generated, as: IDS.consultant })).rejects.toMatchObject(RLS);
    await expect(
      addFile(record, { ...generated, uploadedOrg: IDS.consultant }),
    ).rejects.toMatchObject(RLS);
    await expect(addFile(newId(), generated)).rejects.toMatchObject(RLS);
  });

  it('cannot be passed off as an upload that needs no scan', async () => {
    await expect(addFile(await note(), { status: 'clean' })).rejects.toMatchObject(
      sqlState('AT003'),
    );
  });
});

describe('the orphan sweep, which has no company', () => {
  const lookUp = (database: Database, key: string, projectId: string = IDS.projectA1) =>
    database.withScope({ tenantId: IDS.tenantA, projectId }, async (tx) => {
      const { rows } = await tx.execute<{ status: string | null }>(
        sql`select pm_grants.attachment_status_of_key(${key}) as status`,
      );
      return rows[0]?.status ?? null;
    });

  it('learns as the sweeper role that a key is in use, and nothing else', async () => {
    const file = await addFile(await note());

    expect(await lookUp(sweeper, `k/protected-${file}`)).toBe('pending_upload');
    expect(await lookUp(sweeper, `k/protected-${file}`, IDS.projectA2)).toBeNull();
    expect(await lookUp(sweeper, 'k/unknown')).toBeNull();
  });

  it('keeps the lookup from the role the API and the worker log in with', async () => {
    await expect(lookUp(fixture.database, 'k/unknown')).rejects.toMatchObject(RLS);
  });
});

describe('a new pending upload', () => {
  it.each([
    ['a hash', { sha256: 'a'.repeat(64) }],
    ['a scan time', { scanned: true }],
  ])('cannot arrive with %s', async (_what, input) => {
    await expect(addFile(await note(), input)).rejects.toMatchObject(sqlState('AT003'));
  });

  it.each(['rejected', 'deleted'])('keeps its stored key on the way to %s', async (status) => {
    const file = await addFile(await note());

    await expect(
      update(IDS.contractor, file, sql`status = ${status}, storage_key = ${`s/protected-${file}`}`),
    ).rejects.toMatchObject(sqlState('AT001'));
  });
});

describe('the sweeper role on the table itself', () => {
  const scope = { tenantId: IDS.tenantA, projectId: IDS.projectA1 };

  /** A file of the contractor, taken through the states that lead to `status`. */
  async function fileIn(status: 'pending_upload' | 'quarantined' | 'clean'): Promise<string> {
    const file = await addFile(await note());
    if (status !== 'pending_upload') {
      await update(IDS.contractor, file, sql`status = 'quarantined', sha256 = ${'a'.repeat(64)}`);
    }
    if (status === 'clean') {
      await update(IDS.contractor, file, sql`status = 'clean'`);
    }
    return file;
  }

  const statusOf = async (id: string) => {
    const { rows } = await fixture.postgres.adminPool.query<{ status: string }>(
      'select status from grt_attachments where id = $1',
      [id],
    );
    return rows[0]?.status;
  };

  it('sees pending uploads, and no quarantined or clean file', async () => {
    const [pending, quarantined, clean] = [
      await fileIn('pending_upload'),
      await fileIn('quarantined'),
      await fileIn('clean'),
    ];

    const { rows } = await sweeper.withScope(scope, (tx) =>
      tx.execute<{ id: string }>(sql`select id from grt_attachments`),
    );
    const seen = rows.map((row) => row.id);

    expect(seen).toContain(pending);
    expect(seen).not.toContain(quarantined);
    expect(seen).not.toContain(clean);
  });

  it('moves pending uploads only, even in a statement that reads no column', async () => {
    const pending = await fileIn('pending_upload');
    const quarantined = await fileIn('quarantined');
    const clean = await fileIn('clean');

    // Without a WHERE clause the select policy plays no part: the update policy stands alone.
    await sweeper.withScope(scope, (tx) =>
      tx.execute(sql`update grt_attachments set status = 'deleted'`),
    );

    expect(await statusOf(pending)).toBe('deleted');
    expect(await statusOf(quarantined)).toBe('quarantined');
    expect(await statusOf(clean)).toBe('clean');
  });
});
