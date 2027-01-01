import { createHash } from 'node:crypto';
import { documentDrawingConversionRequestedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CadError, type CadFailure } from '../../src/platform/documents/cad/dxf-converter.js';
import {
  dxfConversionConsumer,
  type DxfConversionDependencies,
} from '../../src/platform/documents/jobs/dxf-conversion.consumer.js';
import {
  readDrawingConversion,
  requestDrawingConversion,
} from '../../src/platform/documents/jobs/request-drawing-conversion.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';
import { sqlStateOf } from './sql-state.js';

// The worker's job: read the stored drawing, convert it, file the PDF on the same record. The
// converter is a stand-in here; its own tests run the real one.

const SOURCE = new TextEncoder().encode('0\nSECTION');
const PDF = new TextEncoder().encode('%PDF converted');
const REPORT = {
  pages: [{ name: 'Layout1', widthMm: 420, heightMm: 297, scale: 'as-drawn' as const }],
  problems: [{ kind: 'replaced-font', name: 'romans.shx', count: 1 }],
};
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');
const storage = new InMemoryObjectStorage();
const log = () => undefined;
let convert: DxfConversionDependencies['convert'];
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

/** A scanned DXF of the contractor, its bytes stored, and its conversion asked for. */
async function requested(stored: Uint8Array = SOURCE, contentType = 'image/vnd.dxf') {
  convert = () => Promise.resolve({ ...REPORT, pdf: PDF });
  const recordId = newId();
  const attachmentId = newId();
  await fixture.createNote(IDS.contractor, recordId);
  const prefix = `t/${IDS.tenantA}/${IDS.projectA1}`;
  const key = `${prefix}/stored/protected-${attachmentId}`;
  storage.simulateUpload(key, stored, contentType);
  const jobId = await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`
      insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
        uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
      values (${attachmentId}, ${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${recordId},
        ${IDS.user}, ${IDS.contractor}, 'plan.dxf', ${contentType}, ${SOURCE.length},
        ${`${prefix}/pending/protected-${attachmentId}`})`);
    await tx.execute(sql`update grt_attachments set status = 'quarantined', sha256 = ${sha(SOURCE)},
      storage_key = ${key} where id = ${attachmentId}`);
    await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${attachmentId}`);
    return requestDrawingConversion(tx, new Outbox(), {
      projectId: IDS.projectA1,
      recordType: SAMPLE_RECORD_TYPE,
      recordId,
      attachmentId,
      orgId: IDS.contractor,
      sourceSha256: sha(SOURCE),
    });
  });
  return { jobId, attachmentId, recordId };
}

/** Delivers the job's event as the relay would, signed. */
async function deliver(job: { jobId: string; attachmentId: string }) {
  const consumer = dxfConversionConsumer({
    convert: (bytes, signal) => convert(bytes, signal),
    storage,
    maxSourceBytes: 1024,
  });
  const envelope = await signEnvelope(
    {
      eventId: crypto.randomUUID(),
      eventType: documentDrawingConversionRequestedV1.type,
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'conversion_job',
      aggregateId: job.jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-convert',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: IDS.contractor },
      rulePackVersion: null,
      payload: { job_id: job.jobId, attachment_id: job.attachmentId, org_id: IDS.contractor },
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

const state = (attachmentId: string) =>
  fixture.asParty(IDS.contractor, (tx) => readDrawingConversion(tx, attachmentId));

const update = (jobId: string, set: ReturnType<typeof sql>, party: string = IDS.contractor) =>
  fixture.asParty(party, (tx) =>
    tx.execute(sql`update grt_conversion_jobs set ${set} where id = ${jobId}`),
  );

const confirm = sql`confirmed_by = ${IDS.user}, confirmed_at = now()`;

describe('the conversion of an uploaded drawing', () => {
  it('files the PDF on the record, with what could not be drawn', async () => {
    const job = await requested();

    await deliver(job);

    expect(await state(job.attachmentId)).toMatchObject({
      status: 'succeeded',
      resultAttachmentId: job.jobId,
      resultSha256: sha(PDF),
      report: REPORT,
      confirmedAt: null,
    });
    const files = await fixture.postgres.adminPool.query<{ origin: string; type: string }>(
      `select origin, declared_content_type as type from grt_attachments
       where record_id = $1 order by origin`,
      [job.recordId],
    );
    expect(files.rows).toEqual([
      { origin: 'generated', type: 'application/pdf' },
      { origin: 'uploaded', type: 'image/vnd.dxf' },
    ]);
  });

  it.each<CadFailure>(['SOURCE_UNREADABLE', 'NOTHING_TO_DRAW', 'TOO_LARGE', 'TIME_LIMIT'])(
    'ends the job on %s and files nothing',
    async (code) => {
      const job = await requested();
      convert = () => Promise.reject(new CadError(code));

      await expect(deliver(job)).rejects.toThrow();

      expect(await state(job.attachmentId)).toMatchObject({
        status: 'failed',
        failureCode: code,
        resultAttachmentId: null,
      });
    },
  );

  it('keeps the job for another try when the converter was stopped', async () => {
    const job = await requested();
    convert = () => Promise.reject(new CadError('INTERRUPTED'));

    await expect(deliver(job)).rejects.toThrow();

    expect(await state(job.attachmentId)).toMatchObject({ status: 'queued' });
  });

  it('refuses bytes that are not the ones that were scanned', async () => {
    const job = await requested(new TextEncoder().encode('other'));

    await expect(deliver(job)).rejects.toThrow();

    expect(await state(job.attachmentId)).toMatchObject({ failureCode: 'SOURCE_CHANGED' });
  });

  it('takes no job for a file that is not a drawing', async () => {
    expect(await sqlStateOf(requested(SOURCE, 'application/pdf'))).toBe('CJ001');
  });
});

describe('the guard of a conversion job', () => {
  it('takes a confirmation only once there is a PDF, and only one', async () => {
    const job = await requested();
    expect(await sqlStateOf(update(job.jobId, confirm))).toBe('CJ004');

    await deliver(job);
    await update(job.jobId, confirm);

    expect((await state(job.attachmentId))?.confirmedBy).toBe(IDS.user);
    expect(await sqlStateOf(update(job.jobId, sql`confirmed_at = now()`))).toBe('CJ002');
  });

  it('keeps the file and the result of a job', async () => {
    const job = await requested();
    await deliver(job);

    const other = sql`source_sha256 = ${'ab'.repeat(32)}`;
    expect(await sqlStateOf(update(job.jobId, other))).toBe('CJ002');
    expect(await sqlStateOf(update(job.jobId, sql`report = '{}'::jsonb`))).toBe('CJ002');
  });

  it('shows a job to no other company, and lets none confirm it', async () => {
    const job = await requested();
    await deliver(job);

    const seen = await fixture.asParty(IDS.consultant, (tx) =>
      readDrawingConversion(tx, job.attachmentId),
    );
    await update(job.jobId, confirm, IDS.consultant);

    expect(seen).toBeUndefined();
    expect((await state(job.attachmentId))?.confirmedBy).toBeNull();
  });
});
