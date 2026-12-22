import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  readCanonicalCopy,
  requestCanonicalCopy,
  type CanonicalCopyRequest,
} from '../../src/platform/documents/jobs/request-canonical-copy.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';

// The job table of canonical copies and the call that asks for one, against the real database.

const SHA = 'ab'.repeat(32);
const outbox = new Outbox();
let fixture: GrantsFixture;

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

/** A scanned PDF of the contractor on a note of its own, as the upload pipeline leaves it. */
async function cleanPdf(type = 'application/pdf'): Promise<CanonicalCopyRequest> {
  const recordId = newId();
  const attachmentId = newId();
  await fixture.createNote(IDS.contractor, recordId);
  const key = `t/${IDS.tenantA}/${IDS.projectA1}/pending/protected-${attachmentId}`;
  await fixture.asParty(IDS.contractor, (tx) =>
    tx.execute(sql`
      insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
        uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
      values (${attachmentId}, ${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${recordId},
        ${IDS.user}, ${IDS.contractor}, 'plan.pdf', ${type}, 10, ${key})`),
  );
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`update grt_attachments set status = 'quarantined', sha256 = ${SHA},
      storage_key = ${key.replace('/pending/', '/stored/')} where id = ${attachmentId}`);
    await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${attachmentId}`);
  });
  return {
    projectId: IDS.projectA1,
    recordType: SAMPLE_RECORD_TYPE,
    recordId,
    attachmentId,
    orgId: IDS.contractor,
    sourceSha256: SHA,
  };
}

const ask = (request: CanonicalCopyRequest, as: string = request.orgId) =>
  fixture.asParty(as, (tx) => requestCanonicalCopy(tx, outbox, request));

const eventsFor = async (jobId: string) =>
  (
    await fixture.postgres.adminPool.query<{ payload: unknown; project_id: string }>(
      `select payload, project_id from outbox_event
       where event_type = 'document.canonical_copy_requested.v1' and aggregate_id = $1`,
      [jobId],
    )
  ).rows;

describe('asking for a canonical copy', () => {
  it('writes one queued job and its event, however often it is asked', async () => {
    const request = await cleanPdf();

    const first = await ask(request);
    const second = await ask(request);

    expect(second).toEqual({ jobId: first.jobId, created: false });
    expect(first.created).toBe(true);
    expect(await eventsFor(first.jobId)).toEqual([
      {
        project_id: IDS.projectA1,
        payload: {
          job_id: first.jobId,
          attachment_id: request.attachmentId,
          org_id: IDS.contractor,
        },
      },
    ]);
  });

  it('shows the job to a company granted the record, and to no other', async () => {
    const request = await cleanPdf();
    await ask(request);
    await fixture.asParty(IDS.contractor, (tx) =>
      fixture.grants.grant(
        tx,
        { userId: IDS.user },
        {
          recordType: SAMPLE_RECORD_TYPE,
          recordId: request.recordId,
          orgId: IDS.consultant,
          grantRole: 'reviewer',
        },
      ),
    );
    const seenBy = (org: string) =>
      fixture.asParty(org, (tx) => readCanonicalCopy(tx, request.attachmentId));

    expect(await seenBy(IDS.consultant)).toMatchObject({ status: 'queued', hiddenLayers: null });
    expect(await seenBy(IDS.client)).toBeUndefined();
  });

  it.each([
    ['a company that does not hold the record', {}, IDS.client],
    ['a hash that is not the stored file’s', { sourceSha256: 'cd'.repeat(32) }, IDS.contractor],
    ['a record the file does not belong to', { recordId: newId() }, IDS.contractor],
  ])('refuses %s', async (_label, change, as) => {
    const request = await cleanPdf();

    await expect(ask({ ...request, ...change }, as)).rejects.toThrow();
  });

  it('refuses a file that is no PDF', async () => {
    await expect(ask(await cleanPdf('image/png'))).rejects.toThrow();
  });

  it('never lets the job point at another file or company', async () => {
    const request = await cleanPdf();
    const { jobId } = await ask(request);

    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(
          sql`update grt_document_jobs set source_sha256 = ${'cd'.repeat(32)} where id = ${jobId}`,
        ),
      ),
    ).rejects.toThrow();
  });
});
