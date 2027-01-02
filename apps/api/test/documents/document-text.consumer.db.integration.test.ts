import { createHash } from 'node:crypto';
import { documentTextRequestedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type DocumentTextDependencies,
  documentTextConsumer,
} from '../../src/platform/documents/jobs/document-text.consumer.js';
import { requestDocumentText } from '../../src/platform/documents/jobs/request-document-text.js';
import { createTextReader, type TextReader } from '../../src/platform/documents/text/index.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';
import { buildTextReader } from '../support/text-build.js';
import { zipOf } from '../support/zip.js';
import { sqlStateOf } from './sql-state.js';

// The worker's job: read the text of a clean file and keep it page by page, for the readers of the
// file and nobody else. The reader is the real one, in its own process.

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const SOURCE = new Uint8Array(
  zipOf({ 'word/document.xml': '<w:p><w:r><w:t>Basalt parapet coping</w:t></w:r></w:p>' }),
);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');
const storage = new InMemoryObjectStorage();
const logged: string[] = [];
const log = (fields: unknown, message: string) => {
  logged.push(JSON.stringify({ fields, message }));
};
let reader: TextReader;
let fixture: GrantsFixture;

beforeAll(async () => {
  reader = createTextReader({ entry: await buildTextReader('consumer-test') });
  fixture = await startGrantsFixture({ poolMax: 2 });
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Uploader')`,
    [IDS.user, IDS.tenantA],
  );
});

afterAll(async () => {
  await fixture.stop();
});

const dependencies: DocumentTextDependencies = {
  reader: { read: (source, options) => reader.read(source, options) },
  storage,
  maxSourceBytes: 1_000_000,
  outbox: new Outbox(),
  recogniseScans: false,
};

/** A clean Word file of the contractor, and its text asked for. */
async function requested(stored: Uint8Array = SOURCE) {
  const recordId = newId();
  const attachmentId = newId();
  await fixture.createNote(IDS.contractor, recordId);
  const prefix = `t/${IDS.tenantA}/${IDS.projectA1}`;
  const key = `${prefix}/stored/protected-${attachmentId}`;
  storage.simulateUpload(key, stored, DOCX);
  const ask = (tx: Parameters<typeof requestDocumentText>[0]) =>
    requestDocumentText(tx, new Outbox(), {
      projectId: IDS.projectA1,
      recordType: SAMPLE_RECORD_TYPE,
      recordId,
      attachmentId,
      orgId: IDS.contractor,
      sourceSha256: sha(SOURCE),
    });
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`
      insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
        uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
      values (${attachmentId}, ${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${recordId},
        ${IDS.user}, ${IDS.contractor}, 'notes.docx', ${DOCX}, ${SOURCE.length},
        ${`${prefix}/pending/protected-${attachmentId}`})`);
    await tx.execute(sql`update grt_attachments set status = 'quarantined', sha256 = ${sha(SOURCE)},
      storage_key = ${key} where id = ${attachmentId}`);
    await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${attachmentId}`);
    await ask(tx);
    // Asking again changes nothing.
    await ask(tx);
  });
  const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
    'select id from grt_text_jobs where attachment_id = $1',
    [attachmentId],
  );
  expect(rows).toHaveLength(1);
  return { jobId: rows[0]?.id ?? '', attachmentId, recordId };
}

type Job = Awaited<ReturnType<typeof requested>>;

/** Delivers the job's event as the relay would, signed. */
async function deliver(job: Job, orgId: string = IDS.contractor) {
  const consumer = documentTextConsumer(dependencies);
  const envelope = await signEnvelope(
    {
      eventId: crypto.randomUUID(),
      eventType: documentTextRequestedV1.type,
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'document_job',
      aggregateId: job.jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-text',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: orgId },
      rulePackVersion: null,
      payload: { job_id: job.jobId, attachment_id: job.attachmentId, org_id: orgId },
    },
    keys,
  );
  return runConsumerDelivery(
    {
      database: fixture.database,
      keys,
      clock: systemClock,
      logger: { info: log, warn: log, error: log },
    },
    consumer,
    envelope,
  );
}

/** The page text a company is given, as the application reads it. */
const readBy = (org: string, job: Job) =>
  fixture.asParty(org, async (tx) => {
    const result = await tx.execute(
      sql`select body from grt_document_pages where attachment_id = ${job.attachmentId}
        order by page_no`,
    );
    return (result.rows as { body: string }[]).map((row) => row.body);
  });

const jobRow = async (job: Job) =>
  (
    await fixture.postgres.adminPool.query<Record<string, unknown>>(
      'select status, failure_code, page_count, truncated from grt_text_jobs where id = $1',
      [job.jobId],
    )
  ).rows[0];

const grant = (org: string, job: Job) =>
  fixture.postgres.adminPool.query(
    `insert into record_party_grant (tenant_id, project_id, record_type, record_id, org_id,
       grant_role, granted_by_org_id)
     values ($1, $2, $3, $4, $5, 'reviewer', $6)`,
    [IDS.tenantA, IDS.projectA1, SAMPLE_RECORD_TYPE, job.recordId, org, IDS.contractor],
  );

describe('the text job', () => {
  it('keeps the pages of the file for the company that added it', async () => {
    const job = await requested();

    expect(await deliver(job)).toBe('applied');

    expect(await jobRow(job)).toEqual({
      status: 'succeeded',
      failure_code: null,
      page_count: 1,
      truncated: false,
    });
    expect(await readBy(IDS.contractor, job)).toEqual(['Basalt parapet coping']);
    expect(await deliver(job)).toBe('duplicate');
  });

  it('gives the text to those who hold the record, and only while they do', async () => {
    const job = await requested();
    await deliver(job);
    expect(await readBy(IDS.consultant, job)).toEqual([]);

    await grant(IDS.consultant, job);
    expect(await readBy(IDS.consultant, job)).toEqual(['Basalt parapet coping']);

    await fixture.postgres.adminPool.query(
      'delete from record_party_grant where record_id = $1 and org_id = $2',
      [job.recordId, IDS.consultant],
    );
    expect(await readBy(IDS.consultant, job)).toEqual([]);
  });

  it('gives the text of a removed file to nobody', async () => {
    const job = await requested();
    await deliver(job);

    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`update grt_attachments set status = 'deleted' where id = ${job.attachmentId}`),
    );

    expect(await readBy(IDS.contractor, job)).toEqual([]);
  });

  it('reads nothing of a file removed before its turn', async () => {
    const job = await requested();
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`update grt_attachments set status = 'deleted' where id = ${job.attachmentId}`),
    );
    const read = vi.spyOn(storage, 'readBytes');

    await expect(deliver(job)).rejects.toThrow();

    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    expect(await jobRow(job)).toMatchObject({ status: 'failed', failure_code: 'SOURCE_GONE' });
  });

  it('ends the job when the file cannot be read, and keeps no page', async () => {
    const job = await requested();
    storage.simulateUpload(
      `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${job.attachmentId}`,
      new TextEncoder().encode('something else'),
      DOCX,
    );

    await expect(deliver(job)).rejects.toThrow();

    expect(await jobRow(job)).toMatchObject({ status: 'failed', failure_code: 'SOURCE_CHANGED' });
    expect(await readBy(IDS.contractor, job)).toEqual([]);
  });

  it('reads nothing for a company the file is not of', async () => {
    const job = await requested();
    await grant(IDS.consultant, job);

    await expect(deliver(job, IDS.consultant)).rejects.toThrow();

    expect(await readBy(IDS.contractor, job)).toEqual([]);
  });

  it('lets no company write pages under a file that has no job of its own', async () => {
    const job = await requested();
    await grant(IDS.consultant, job);

    const written = fixture.asParty(IDS.consultant, (tx) =>
      tx.execute(sql`insert into grt_document_pages (tenant_id, project_id, record_type, record_id,
          attachment_id, requested_org_id, page_no, part_no, body)
        values (${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${job.recordId},
          ${job.attachmentId}, ${IDS.consultant}, 1, 1, 'planted words')`),
    );

    expect(await sqlStateOf(written)).toBe('DT003');
  });
});
