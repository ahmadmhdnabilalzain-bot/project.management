import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  readCanonicalCopy,
  requestCanonicalCopy,
  restartCanonicalCopy,
  type CanonicalCopyRequest,
} from '../../src/platform/documents/jobs/request-canonical-copy.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { restartCopy } from '../../src/processes/copy-restart.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';
import { sqlStateOf } from './sql-state.js';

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

describe('asking again for a copy that stays queued', () => {
  const askedLongAgo = (jobId: string) =>
    fixture.postgres.adminPool.query(
      `update grt_document_jobs set requested_at = now() - interval '6 minutes' where id = $1`,
      [jobId],
    );
  const restart = (attachmentId: string, as: string = IDS.contractor) =>
    fixture.asParty(as, (tx) => restartCanonicalCopy(tx, outbox, attachmentId));

  it('sends the event again, and no sooner than five minutes after the last one', async () => {
    const request = await cleanPdf();
    const { jobId } = await ask(request);

    expect(await restart(request.attachmentId)).toBe(false);
    await askedLongAgo(jobId);
    expect(await restart(request.attachmentId)).toBe(true);
    expect(await restart(request.attachmentId)).toBe(false);

    expect(await eventsFor(jobId)).toHaveLength(2);
  });

  it.each(['failed', 'running'])('leaves a job alone that is %s', async (status) => {
    const request = await cleanPdf();
    const { jobId } = await ask(request);
    await fixture.postgres.adminPool.query(
      `update grt_document_jobs set status = $2, lease_until = now() + interval '1 minute'
        where id = $1`,
      [jobId, status],
    );
    await askedLongAgo(jobId);

    expect(await restart(request.attachmentId)).toBe(false);
    expect(await eventsFor(jobId)).toHaveLength(1);
  });

  const set = (jobId: string, assignment: string) =>
    fixture.postgres.adminPool.query(`update grt_document_jobs set ${assignment} where id = $1`, [
      jobId,
    ]);

  it('sends it again for a job whose worker died, once the lease has run out', async () => {
    const request = await cleanPdf();
    const { jobId } = await ask(request);
    await set(jobId, `status = 'running', lease_until = now() - interval '1 second'`);
    await askedLongAgo(jobId);

    expect(await restart(request.attachmentId)).toBe(true);
    expect(await eventsFor(jobId)).toHaveLength(2);
  });

  it('is refused after ten times, and says to upload the file again', async () => {
    const request = await cleanPdf();
    const { jobId } = await ask(request);
    await set(jobId, 'requests = 10');
    await askedLongAgo(jobId);

    expect(await restart(request.attachmentId)).toBe(true);
    // Just asked: left alone like any other job, and not yet refused.
    expect(await restart(request.attachmentId)).toBe(false);
    await askedLongAgo(jobId);
    await expect(restart(request.attachmentId)).rejects.toMatchObject({
      code: 'CANONICAL_COPY_RESTART_LIMIT',
      status: 422,
      message: expect.stringContaining('Upload it again') as string,
    });
    expect(await eventsFor(jobId)).toHaveLength(2);
  });

  it('never counts down', async () => {
    const request = await cleanPdf();
    const { jobId } = await ask(request);
    await set(jobId, 'requests = 3');

    expect(
      await sqlStateOf(
        fixture.asParty(IDS.contractor, (tx) =>
          tx.execute(sql`update grt_document_jobs set requests = 2 where id = ${jobId}`),
        ),
      ),
    ).toBe('DJ005');
  });

  it('is refused to a suspended company with a 403', async () => {
    const request = await cleanPdf();
    const { jobId } = await ask(request);
    await askedLongAgo(jobId);
    const participation = (status: string) =>
      fixture.postgres.adminPool.query(
        `update participants set status = $3 where project_id = $1 and organisation_id = $2`,
        [IDS.projectA1, IDS.contractor, status],
      );
    await participation('suspended');

    try {
      await expect(restart(request.attachmentId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        status: 403,
      });
    } finally {
      await participation('active');
    }
    expect(await eventsFor(jobId)).toHaveLength(1);
  });

  it('is for the company whose file it is', async () => {
    const request = await cleanPdf();
    const { jobId } = await ask(request);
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
    await askedLongAgo(jobId);

    expect(await restart(request.attachmentId, IDS.consultant)).toBe(false);
  });
});

/** A job written by hand, so that one thing about it can be wrong. */
const write = (request: CanonicalCopyRequest, as: string, status = 'queued') =>
  fixture.asParty(as, (tx) =>
    tx.execute(sql`
      insert into grt_document_jobs (id, status, tenant_id, project_id, record_type, record_id,
        attachment_id, requested_org_id, source_sha256)
      values (${newId()}, ${status}, ${IDS.tenantA}, ${request.projectId}, ${request.recordType},
        ${request.recordId}, ${request.attachmentId}, ${request.orgId}, ${request.sourceSha256})`),
  );

describe('an operator restarting a copy by its file id', () => {
  const run = (attachmentId: string, execute: boolean, flags = {}) =>
    restartCopy(
      {
        outboxReader: fixture.postgres.adminPool,
        database: fixture.database,
        outbox,
        installationTenantId: () => Promise.resolve(IDS.tenantA),
      },
      { attachmentId, execute, ...flags },
    );
  const stuck = async () => {
    const request = await cleanPdf();
    const { jobId } = await ask(request);
    await fixture.postgres.adminPool.query(
      `update grt_document_jobs set requested_at = now() - interval '6 minutes' where id = $1`,
      [jobId],
    );
    return { ...request, jobId };
  };

  it('changes nothing without execute, then asks again and audits it', async () => {
    const { attachmentId, jobId } = await stuck();

    await expect(run(attachmentId, false)).resolves.toMatchObject({
      executed: false,
      restarted: false,
      status: 'queued',
    });
    expect(await eventsFor(jobId)).toHaveLength(1);
    await expect(run(attachmentId, true)).resolves.toMatchObject({ restarted: true });

    expect(await eventsFor(jobId)).toHaveLength(2);
    const audit = await fixture.postgres.adminPool.query(
      `select 1 from audit_event where action = 'events.operator.canonical_copy_restart'`,
    );
    expect(audit.rowCount).toBe(1);
  });

  it('asks for the project and company once the outbox has purged the request', async () => {
    const { attachmentId, jobId, projectId, orgId } = await stuck();
    await fixture.postgres.adminPool.query('delete from outbox_event where aggregate_id = $1', [
      jobId,
    ]);

    await expect(run(attachmentId, true)).rejects.toThrow(/--project and --company/);
    await expect(run(attachmentId, true, { projectId, companyId: orgId })).resolves.toMatchObject({
      restarted: true,
    });
  });
});

describe('the guard of a new job', () => {
  it('accepts the row as the request writes it', async () => {
    const request = await cleanPdf();

    expect(await sqlStateOf(write(request, IDS.contractor))).toBe('accepted');
  });

  it('refuses a job that starts anywhere but in the queue', async () => {
    const request = await cleanPdf();

    expect(await sqlStateOf(write(request, IDS.contractor, 'running'))).toBe('DJ001');
  });

  it('refuses a file of another record that the company holds too', async () => {
    const request = await cleanPdf();
    const other = (await cleanPdf()).recordId;

    expect(await sqlStateOf(write({ ...request, recordId: other }, IDS.contractor))).toBe('DJ001');
  });

  it('refuses a job for another company that holds the record', async () => {
    const request = await cleanPdf();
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

    const theirs = { ...request, orgId: IDS.consultant };

    expect(await sqlStateOf(write(theirs, IDS.consultant))).toBe('DJ001');
  });

  it('refuses a file that the worker itself made', async () => {
    const request = await cleanPdf();
    const made = newId();
    await fixture.asParty(IDS.contractor, async (tx) => {
      await tx.execute(sql`select set_config('app.system_writer', 'file_generator', true)`);
      await tx.execute(sql`
        insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
          uploaded_org_id, origin, status, original_filename, declared_content_type, size_bytes,
          sha256, storage_key)
        values (${made}, ${IDS.tenantA}, ${request.projectId}, ${request.recordType},
          ${request.recordId}, ${IDS.user}, ${IDS.contractor}, 'generated', 'clean', 'copy.pdf',
          'application/pdf', 10, ${SHA}, ${`t/${IDS.tenantA}/${request.projectId}/stored/protected-${made}`})`);
    });

    const again = { ...request, attachmentId: made };

    expect(await sqlStateOf(write(again, IDS.contractor))).toBe('DJ001');
  });
});
