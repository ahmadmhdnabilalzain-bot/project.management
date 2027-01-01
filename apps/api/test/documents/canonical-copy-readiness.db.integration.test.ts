import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalCopyReadiness } from '../../src/platform/documents/jobs/canonical-copy-readiness.js';
import { requestCanonicalCopy } from '../../src/platform/documents/jobs/request-canonical-copy.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';

// What a submit asks: are the copies of these uploads there?

const SHA = 'ab'.repeat(32);
const COPY_SHA = 'cd'.repeat(32);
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

const asContractor = (statement: ReturnType<typeof sql>) =>
  fixture.asParty(IDS.contractor, (tx) => tx.execute(statement));

const keyOf = (id: string, stage: 'pending' | 'stored') =>
  `t/${IDS.tenantA}/${IDS.projectA1}/${stage}/protected-${id}`;

/** A file of the contractor, moved as far along the upload pipeline as `status` says. */
async function upload(status = 'clean', type = 'application/pdf') {
  const recordId = newId();
  const id = newId();
  await fixture.createNote(IDS.contractor, recordId);
  await asContractor(sql`
    insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
      uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
    values (${id}, ${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${recordId},
      ${IDS.user}, ${IDS.contractor}, 'plan.pdf', ${type}, 10, ${keyOf(id, 'pending')})`);
  if (status !== 'pending_upload') {
    await asContractor(sql`update grt_attachments set status = 'quarantined', sha256 = ${SHA},
      storage_key = ${keyOf(id, 'stored')} where id = ${id}`);
  }
  if (status !== 'pending_upload' && status !== 'quarantined') {
    await asContractor(sql`update grt_attachments set status = ${status} where id = ${id}`);
  }
  return { id, recordId };
}

async function ask(file: { id: string; recordId: string }) {
  const asked = await fixture.asParty(IDS.contractor, (tx) =>
    requestCanonicalCopy(tx, new Outbox(), {
      projectId: IDS.projectA1,
      recordType: SAMPLE_RECORD_TYPE,
      recordId: file.recordId,
      attachmentId: file.id,
      orgId: IDS.contractor,
      sourceSha256: SHA,
    }),
  );
  return asked.jobId;
}

/** What the worker writes when it has made the copy. */
async function make(file: { id: string; recordId: string }) {
  const jobId = await ask(file);
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`select set_config('app.system_writer', 'file_generator', true)`);
    await tx.execute(sql`
      insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
        uploaded_org_id, origin, status, original_filename, declared_content_type, size_bytes,
        sha256, storage_key)
      values (${jobId}, ${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${file.recordId},
        ${IDS.user}, ${IDS.contractor}, 'generated', 'clean', 'copy.pdf', 'application/pdf', 10,
        ${COPY_SHA}, ${keyOf(jobId, 'stored')})`);
    await tx.execute(sql`update grt_document_jobs set status = 'succeeded',
      result_attachment_id = ${jobId}, result_sha256 = ${COPY_SHA}, hidden_layers = 2,
      omitted_marks = 1 where id = ${jobId}`);
  });
  return jobId;
}

async function fail(file: { id: string; recordId: string }) {
  const jobId = await ask(file);
  await asContractor(sql`update grt_document_jobs set status = 'failed',
    failure_code = 'SOURCE_ENCRYPTED' where id = ${jobId}`);
}

const readiness = (ids: string[], org: string = IDS.contractor) =>
  fixture.asParty(org, (tx) => canonicalCopyReadiness(tx, ids));

describe('whether the copies of some uploads are there', () => {
  it('answers with each copy once all are made', async () => {
    const file = await upload();
    const jobId = await make(file);

    expect(await readiness([file.id])).toEqual({
      answer: 'made',
      copies: [
        {
          attachmentId: file.id,
          copyAttachmentId: jobId,
          sha256: COPY_SHA,
          hiddenLayers: 2,
          omittedMarks: 1,
          pageCount: null,
        },
      ],
    });
  });

  it('needs no copy of anything that is not an uploaded PDF', async () => {
    const photo = await upload('clean', 'image/png');
    const removed = await upload('deleted');
    const file = await upload();
    const jobId = await make(file);

    expect(await readiness([photo.id, removed.id, jobId])).toEqual({ answer: 'made', copies: [] });
    expect(await readiness([])).toEqual({ answer: 'made', copies: [] });
  });

  it.each(['pending_upload', 'quarantined', 'scan_failed'])(
    'is still working on a PDF that is %s',
    async (status) => {
      const file = await upload(status);

      expect(await readiness([file.id])).toEqual({ answer: 'working', attachmentIds: [file.id] });
    },
  );

  it('is still working on a clean PDF with no finished job', async () => {
    const unasked = await upload();
    const queued = await upload();
    await ask(queued);

    expect(await readiness([unasked.id, queued.id])).toEqual({
      answer: 'working',
      attachmentIds: [unasked.id, queued.id],
    });
  });

  it('says why the last attempt did not make a copy that is still awaited', async () => {
    const file = await upload();
    await ask(file);
    await fixture.postgres.adminPool.query(
      `update grt_document_jobs set failure_code = 'EFFECT_TIMEOUT' where attachment_id = $1`,
      [file.id],
    );

    expect(await readiness([file.id])).toEqual({
      answer: 'working',
      attachmentIds: [file.id],
      lastFailures: [{ attachmentId: file.id, failureCode: 'EFFECT_TIMEOUT' }],
    });
  });

  it('names no code of the transport or the database, for a job ended or awaited', async () => {
    const ended = await upload();
    const awaited = await upload();
    await ask(ended);
    await ask(awaited);
    const holds = (id: string, assignment: string) =>
      fixture.postgres.adminPool.query(
        `update grt_document_jobs set ${assignment} where attachment_id = $1`,
        [id],
      );
    await holds(ended.id, `status = 'failed', failure_code = 'JOB_NOT_CLAIMABLE'`);
    await holds(awaited.id, `failure_code = 'DB_UNAVAILABLE'`);

    expect(await readiness([ended.id])).toEqual({
      answer: 'refused',
      refused: [{ attachmentId: ended.id, failureCode: 'FAILED' }],
    });
    expect(await readiness([awaited.id])).toMatchObject({
      lastFailures: [{ attachmentId: awaited.id, failureCode: 'SERVICE_FAULT' }],
    });
  });

  it('says why a copy was refused, before anything that is still working', async () => {
    const failed = await upload();
    await fail(failed);
    const infected = await upload('infected');
    const rejected = await upload('rejected');
    const waiting = await upload();

    expect(await readiness([waiting.id, failed.id, infected.id, rejected.id])).toEqual({
      answer: 'refused',
      refused: [
        { attachmentId: failed.id, failureCode: 'SOURCE_ENCRYPTED' },
        { attachmentId: infected.id, failureCode: 'SOURCE_INFECTED' },
        { attachmentId: rejected.id, failureCode: 'SOURCE_REJECTED' },
      ],
    });
  });

  it('never calls a file made that the company cannot see', async () => {
    const file = await upload();
    await make(file);

    await expect(readiness([file.id], IDS.consultant)).rejects.toThrow(file.id);
    await expect(readiness([newId()])).rejects.toThrow('not visible');
  });
});
