import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { textBackfillRun } from '../../src/modules/document-control/text-backfill/text-backfill.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { markSystemWriter } from '../../src/platform/grants/system-writer.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';

// Files uploaded before their text was read: the worker asks for it, a few at a time, as the
// company that added each, and never twice.

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF = 'application/pdf';
const SHA = createHash('sha256').update('file').digest('hex');

let fixture: GrantsFixture;
const warned: unknown[] = [];

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 2 });
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Uploader')`,
    [IDS.user, IDS.tenantA],
  );
});

afterAll(async () => {
  await fixture.stop();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  warned.length = 0;
  // Every test starts with nothing left to ask for.
  await run({ limit: 1_000 });
});

interface Upload {
  readonly org?: string;
  readonly contentType?: string;
  readonly status?: 'quarantined' | 'clean' | 'deleted';
  readonly recordType?: string;
  /** The record it goes on, when it is not a new one. */
  readonly on?: string;
}

/** A file on a record, as it stood before the upgrade: nobody has asked for its text. */
async function uploaded({
  org = IDS.contractor,
  contentType = DOCX,
  status = 'clean',
  recordType = SAMPLE_RECORD_TYPE,
  on,
}: Upload = {}) {
  const recordId = on ?? newId();
  const id = newId();
  if (on === undefined) await fixture.createNote(org, recordId);
  if (recordType !== SAMPLE_RECORD_TYPE) {
    await fixture.postgres.adminPool.query(
      `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
         grant_role, granted_by_org_id)
       values ($1, $2, $3, $4, $5, 'originator', $5)`,
      [IDS.tenantA, IDS.projectA1, recordType, recordId, org],
    );
  }
  const prefix = `t/${IDS.tenantA}/${IDS.projectA1}`;
  await fixture.asParty(org, async (tx) => {
    await tx.execute(sql`
      insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
        uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
      values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${recordType}, ${recordId}, ${IDS.user},
        ${org}, 'file', ${contentType}, 4, ${`${prefix}/pending/protected-${id}`})`);
    await tx.execute(sql`update grt_attachments set status = 'quarantined', sha256 = ${SHA},
      storage_key = ${`${prefix}/stored/protected-${id}`} where id = ${id}`);
    if (status === 'quarantined') return;
    await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${id}`);
    if (status === 'deleted') {
      await tx.execute(sql`update grt_attachments set status = 'deleted' where id = ${id}`);
    }
  });
  return { id, recordId };
}

/** The canonical copy an earlier upload of a PDF has, filed the way the copy job files it. */
async function copyOf(source: { id: string; recordId: string }) {
  const id = newId();
  await fixture.postgres.adminPool.query(
    `insert into grt_document_jobs (id, tenant_id, project_id, record_type, record_id,
       attachment_id, requested_org_id, source_sha256)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      IDS.tenantA,
      IDS.projectA1,
      SAMPLE_RECORD_TYPE,
      source.recordId,
      source.id,
      IDS.contractor,
      SHA,
    ],
  );
  await fixture.asParty(IDS.contractor, async (tx) => {
    await markSystemWriter(tx, 'file_generator');
    await tx.execute(sql`
      insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
        uploaded_org_id, origin, status, original_filename, declared_content_type, size_bytes,
        sha256, storage_key)
      values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${source.recordId},
        ${IDS.user}, ${IDS.contractor}, 'generated', 'clean', 'file', ${PDF}, 4, ${SHA},
        ${`t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${id}`})`);
    await tx.execute(sql`update grt_document_jobs set status = 'succeeded',
      result_attachment_id = ${id}, result_sha256 = ${SHA} where id = ${id}`);
  });
  return { id };
}

function run({ limit = 100, controller = new AbortController(), outbox = new Outbox() } = {}) {
  const logger = {
    info: () => undefined,
    warn: (fields: unknown) => warned.push(fields),
    error: () => undefined,
  };
  const job = textBackfillRun(fixture.database, outbox, logger, {
    recordTypes: [SAMPLE_RECORD_TYPE],
    limit,
    tenantOf: () => Promise.resolve(IDS.tenantA),
  });
  return job({
    signal: controller.signal,
    state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
  });
}

/** The company each job of these files was asked for by, and its event. */
async function asked(...files: readonly { id: string }[]) {
  const { rows } = await fixture.postgres.adminPool.query<{ file: string; org: string }>(
    `select j.attachment_id as file, j.requested_org_id as org
     from grt_text_jobs j
     join outbox_event e on e.aggregate_id = j.id
     where j.attachment_id = any($1)`,
    [files.map((file) => file.id)],
  );
  return new Map(rows.map((row) => [row.file, row.org]));
}

describe('the text of files uploaded earlier', () => {
  it('is asked for Office files and PDF copies, as the company that added each, once', async () => {
    const word = await uploaded();
    const sheet = await uploaded({ contentType: XLSX, org: IDS.consultant });
    const original = await uploaded({ contentType: PDF });
    const copy = await copyOf(original);
    // Others who hold a record read its text too; they never ask for it, whoever has the turn first.
    for (const { recordId } of [word, sheet]) {
      for (const org of [IDS.client, IDS.consultant, IDS.contractor]) {
        await fixture.postgres.adminPool.query(
          `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
             grant_role, granted_by_org_id)
           values ($1, $2, $3, $4, $5, 'reviewer', $5)
           on conflict do nothing`,
          [IDS.tenantA, IDS.projectA1, SAMPLE_RECORD_TYPE, recordId, org],
        );
      }
    }

    expect(await run()).toEqual({ asked: 3, failed: 0 });

    expect(await asked(word, sheet, original, copy)).toEqual(
      new Map([
        [word.id, IDS.contractor],
        [sheet.id, IDS.consultant],
        // The copy is read, never the upload it was made from.
        [copy.id, IDS.contractor],
      ]),
    );
    expect(await run()).toEqual({ asked: 0, failed: 0 });
  });

  it.each([
    ['a file that is not scanned yet', { status: 'quarantined' as const }],
    ['a removed file', { status: 'deleted' as const }],
    ['a picture', { contentType: 'image/png' }],
    ['a file of a record whose text is not searched', { recordType: 'other_record' }],
  ])('is not asked for %s', async (_name, upload) => {
    const file = await uploaded(upload);

    expect(await run()).toEqual({ asked: 0, failed: 0 });
    expect(await asked(file)).toEqual(new Map());
  });

  it('is asked for a few files a turn, and the rest in the turns after', async () => {
    const files = [await uploaded(), await uploaded(), await uploaded()];

    expect(await run({ limit: 2 })).toEqual({ asked: 2, failed: 0 });
    expect(await run({ limit: 2 })).toEqual({ asked: 1, failed: 0 });
    expect((await asked(...files)).size).toBe(3);
  });

  it('reads no company once the worker is stopping', async () => {
    const file = await uploaded();
    const controller = new AbortController();
    controller.abort();
    const scoped = vi.spyOn(fixture.database, 'withScope');

    expect(await run({ controller })).toEqual({ asked: 0, failed: 0 });
    expect(scoped).not.toHaveBeenCalled();
    expect(await asked(file)).toEqual(new Map());
  });

  it('stops after the file in hand when the worker is told to stop', async () => {
    const files = [await uploaded(), await uploaded()];
    const controller = new AbortController();
    const outbox = new Outbox();
    const emit = outbox.emit.bind(outbox);
    vi.spyOn(outbox, 'emit').mockImplementation(async (tx, contract, input) => {
      controller.abort();
      return emit(tx, contract, input);
    });

    expect(await run({ controller, outbox })).toEqual({ asked: 1, failed: 0 });
    expect((await asked(...files)).size).toBe(1);
  });

  it('goes on past a file that cannot be asked for, and says which', async () => {
    const [first, second] = [await uploaded(), await uploaded()];
    const outbox = new Outbox();
    vi.spyOn(outbox, 'emit').mockRejectedValueOnce(new TypeError('no'));

    expect(await run({ outbox })).toEqual({ asked: 1, failed: 1 });
    expect(warned).toEqual([
      expect.objectContaining({ attachmentId: first.id, code: 'TEXT_BACKFILL_FAILED' }),
    ]);
    expect([...(await asked(first, second)).keys()]).toEqual([second.id]);
    // It left no job behind, so the next turn takes it.
    expect(await run()).toEqual({ asked: 1, failed: 0 });
  });
});
