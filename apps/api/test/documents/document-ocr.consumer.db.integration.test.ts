/** Scanned pages: asked for by the text job, read by the OCR job, held by the file's readers. */
import { createHash } from 'node:crypto';
import { PDFDocument } from '@cantoo/pdf-lib';
import { documentOcrRequestedV1, documentTextRequestedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { systemClock } from '../../src/platform/events/clock.js';
import { documentOcrConsumer } from '../../src/platform/documents/jobs/document-ocr.consumer.js';
import { documentTextConsumer } from '../../src/platform/documents/jobs/document-text.consumer.js';
import { requestDocumentOcr } from '../../src/platform/documents/jobs/request-document-ocr.js';
import { requestDocumentText } from '../../src/platform/documents/jobs/request-document-text.js';
import { RecogniseError } from '../../src/platform/documents/ocr/index.js';
import { createTextReader, type TextReader } from '../../src/platform/documents/text/index.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import type { ConsumerDefinition } from '../../src/platform/events/consumers/define-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { createTurns } from '../../src/platform/process/turns.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { buildTextReader } from '../support/text-build.js';

const PDF = 'application/pdf';
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');
const storage = new InMemoryObjectStorage();
const quiet = () => undefined;
let reader: TextReader;
let fixture: GrantsFixture;
/** Seven pages without any text, as a scanner gives them. */
let scan: Uint8Array;

beforeAll(async () => {
  reader = createTextReader({ entry: await buildTextReader('ocr-consumer-test') });
  fixture = await startGrantsFixture({ poolMax: 2 });
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Uploader')`,
    [IDS.user, IDS.tenantA],
  );
  const document = await PDFDocument.create();
  for (let page = 0; page < 7; page += 1) document.addPage([200, 200]);
  scan = await document.save();
});

afterAll(async () => {
  await fixture.stop();
});

/** A clean scanned file of the contractor, and its text asked for. */
async function uploaded() {
  const recordId = newId();
  const attachmentId = newId();
  await fixture.createNote(IDS.contractor, recordId);
  const prefix = `t/${IDS.tenantA}/${IDS.projectA1}`;
  const key = `${prefix}/stored/protected-${attachmentId}`;
  storage.simulateUpload(key, scan, PDF);
  await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`
      insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
        uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
      values (${attachmentId}, ${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${recordId},
        ${IDS.user}, ${IDS.contractor}, 'scan.pdf', ${PDF}, ${scan.length},
        ${`${prefix}/pending/protected-${attachmentId}`})`);
    await tx.execute(sql`update grt_attachments set status = 'quarantined', sha256 = ${sha(scan)},
      storage_key = ${key} where id = ${attachmentId}`);
    await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${attachmentId}`);
    await requestDocumentText(tx, new Outbox(), {
      projectId: IDS.projectA1,
      recordType: SAMPLE_RECORD_TYPE,
      recordId,
      attachmentId,
      orgId: IDS.contractor,
      sourceSha256: sha(scan),
    });
  });
  return { attachmentId, recordId };
}

type File = Awaited<ReturnType<typeof uploaded>>;

async function deliver(consumer: ConsumerDefinition, eventType: string, jobId: string, file: File) {
  const envelope = await signEnvelope(
    {
      eventId: crypto.randomUUID(),
      eventType,
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'document_job',
      aggregateId: jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-ocr',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: IDS.contractor },
      rulePackVersion: null,
      payload: { job_id: jobId, attachment_id: file.attachmentId, org_id: IDS.contractor },
    },
    keys,
  );
  return runConsumerDelivery(
    {
      database: fixture.database,
      keys,
      clock: systemClock,
      logger: { info: quiet, warn: quiet, error: quiet },
    },
    consumer,
    envelope,
  );
}

const rowsOf = async (query: string, file: File) =>
  (await fixture.postgres.adminPool.query<Record<string, unknown>>(query, [file.attachmentId]))
    .rows;

const batches = (file: File) =>
  rowsOf(
    `select id, status, failure_code, pages, unread_pages from grt_ocr_jobs
      where attachment_id = $1 order by first_page`,
    file,
  );

/** Runs the text job of a file, which asks for its scanned pages when `recognise` is set. */
async function readText(file: File, recogniseScans = true) {
  const [job] = await rowsOf('select id from grt_text_jobs where attachment_id = $1', file);
  const consumer = documentTextConsumer({
    reader,
    storage,
    maxSourceBytes: 1_000_000,
    outbox: new Outbox(),
    recogniseScans,
  });
  return deliver(consumer, documentTextRequestedV1.type, String(job?.['id']), file);
}

/** Runs one batch; `pages` says what each page gives. */
async function readBatch(file: File, batch: number, pages: (pageNo: number) => string) {
  const consumer = documentOcrConsumer({
    recognise: (_source, pageNo) => {
      const given = pages(pageNo);
      if (given === 'TIME_LIMIT' || given === 'FAILED' || given === 'UNREADABLE') {
        return Promise.reject(new RecogniseError(given));
      }
      return Promise.resolve(given);
    },
    turns: createTurns(),
    storage,
    maxSourceBytes: 1_000_000,
  });
  const job = (await batches(file))[batch];
  return deliver(consumer, documentOcrRequestedV1.type, String(job?.['id']), file);
}

const textOf = (org: string, file: File) =>
  fixture.asParty(org, async (tx) => {
    const result = await tx.execute(
      sql`select page_no, part_no, body from grt_document_pages
        where attachment_id = ${file.attachmentId} order by page_no, part_no`,
    );
    return result.rows;
  });

describe('a scanned file', () => {
  it('has its pages asked for in batches, once', async () => {
    const file = await uploaded();

    expect(await readText(file)).toBe('applied');

    expect((await batches(file)).map((job) => job['pages'])).toEqual([
      [1, 2, 3, 4, 5],
      [6, 7],
    ]);
  });

  it('is asked for once, however often', async () => {
    const file = await uploaded();

    await fixture.asParty(IDS.contractor, async (tx) => {
      for (const _ of [1, 2]) {
        await requestDocumentOcr(
          tx,
          new Outbox(),
          {
            projectId: IDS.projectA1,
            recordType: SAMPLE_RECORD_TYPE,
            recordId: file.recordId,
            attachmentId: file.attachmentId,
            orgId: IDS.contractor,
            sourceSha256: sha(scan),
          },
          [1, 2],
        );
      }
    });

    expect(await batches(file)).toHaveLength(1);
  });

  it('is left alone where scans are not read', async () => {
    const file = await uploaded();

    await readText(file, false);

    expect(await batches(file)).toEqual([]);
  });

  it('gets the words of its pages, for the readers of the file only', async () => {
    const file = await uploaded();
    await readText(file);

    expect(await readBatch(file, 1, (pageNo) => (pageNo === 6 ? 'Basalt' : ''))).toBe('applied');

    expect(await textOf(IDS.contractor, file)).toEqual([
      { page_no: 6, part_no: 101, body: 'Basalt' },
    ]);
    expect(await textOf(IDS.consultant, file)).toEqual([]);
    expect((await batches(file))[1]).toMatchObject({ status: 'succeeded', unread_pages: [] });
  });

  it('keeps the other pages when one takes too long, and notes that one', async () => {
    const file = await uploaded();
    await readText(file);

    await readBatch(file, 1, (pageNo) => (pageNo === 6 ? 'TIME_LIMIT' : 'Coping'));

    expect((await batches(file))[1]).toMatchObject({ status: 'succeeded', unread_pages: [6] });
    expect(await textOf(IDS.contractor, file)).toMatchObject([{ page_no: 7 }]);
  });

  it('ends the batch when the file cannot be drawn', async () => {
    const file = await uploaded();
    await readText(file);

    await expect(readBatch(file, 1, () => 'UNREADABLE')).rejects.toThrow();

    expect((await batches(file))[1]).toMatchObject({
      status: 'failed',
      failure_code: 'UNREADABLE',
    });
  });

  it('is tried again after an unexpected failure', async () => {
    const file = await uploaded();
    await readText(file);

    await expect(readBatch(file, 1, () => 'FAILED')).rejects.toThrow();

    expect((await batches(file))[1]).toMatchObject({ status: 'queued' });
  });

  it('is not read after it is removed', async () => {
    const file = await uploaded();
    await readText(file);
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(
        sql`update grt_attachments set status = 'deleted' where id = ${file.attachmentId}`,
      ),
    );

    await expect(readBatch(file, 0, () => 'never')).rejects.toThrow();

    expect((await batches(file))[0]).toMatchObject({ failure_code: 'SOURCE_GONE' });
  });
});
