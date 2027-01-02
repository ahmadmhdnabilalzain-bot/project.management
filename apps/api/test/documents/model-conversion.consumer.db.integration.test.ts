import { createHash } from 'node:crypto';
import { documentModelConversionRequestedV1, type ModelManifest } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GLB_CONTENT_TYPE,
  modelConversionConsumer,
  type ModelConversionDependencies,
} from '../../src/platform/documents/jobs/model-conversion.consumer.js';
import {
  readModelJob,
  requestModelConversion,
} from '../../src/platform/documents/jobs/request-model-conversion.js';
import { ModelError, type ModelFailure } from '../../src/platform/documents/model/ifc-converter.js';
import { SystemAttachmentRuntime } from '../../src/modules/attachments/attachment.runtime.js';
import { sweepProtectedOrphans } from '../../src/modules/attachments/attachment.orphan-sweep.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';
import { sqlStateOf } from './sql-state.js';

// The worker's job: read the stored model, convert it, store the parts and note them. The
// converter is a stand-in here; its own tests run the real one.

const SOURCE = new TextEncoder().encode('ISO-10303-21;');
const PARTS = [new TextEncoder().encode('glTF one'), new TextEncoder().encode('glTF two')];
const part = (bytes: Uint8Array) => ({
  storey: 'Ground',
  level: 0,
  elements: 1,
  triangles: 12,
  bytes: bytes.length,
  min: [0, 0, 0] as [number, number, number],
  max: [1, 1, 1] as [number, number, number],
});
const MANIFEST: ModelManifest = {
  version: 1,
  offset: [0, 0, 0],
  elements: 2,
  triangles: 24,
  parts: PARTS.map(part),
};
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');
const storage = new InMemoryObjectStorage();
const log = () => undefined;
let convertModel: ModelConversionDependencies['convertModel'];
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

/** A scanned IFC file of the contractor, its bytes stored, and its model asked for. */
async function requested(stored: Uint8Array = SOURCE, contentType = 'application/x-step') {
  convertModel = () => Promise.resolve({ manifest: MANIFEST, parts: PARTS });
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
        ${IDS.user}, ${IDS.contractor}, 'tower.ifc', ${contentType}, ${SOURCE.length},
        ${`${prefix}/pending/protected-${attachmentId}`})`);
    await tx.execute(sql`update grt_attachments set status = 'quarantined', sha256 = ${sha(SOURCE)},
      storage_key = ${key} where id = ${attachmentId}`);
    await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${attachmentId}`);
    return requestModelConversion(tx, new Outbox(), {
      projectId: IDS.projectA1,
      recordType: SAMPLE_RECORD_TYPE,
      recordId,
      attachmentId,
      orgId: IDS.contractor,
      sourceSha256: sha(SOURCE),
    });
  });
  return { jobId, attachmentId, recordId, key };
}

/** Delivers the job's event as the relay would, signed. */
async function deliver(job: { jobId: string; attachmentId: string }) {
  const consumer = modelConversionConsumer({
    convertModel: (bytes, signal) => convertModel(bytes, signal),
    storage,
    maxSourceBytes: 1024,
  });
  const envelope = await signEnvelope(
    {
      eventId: crypto.randomUUID(),
      eventType: documentModelConversionRequestedV1.type,
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'model_job',
      aggregateId: job.jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-model',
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

const state = (attachmentId: string, party: string = IDS.contractor) =>
  fixture.asParty(party, (tx) => readModelJob(tx, attachmentId));

const update = (jobId: string, set: ReturnType<typeof sql>) =>
  fixture.asParty(IDS.contractor, (tx) =>
    tx.execute(sql`update grt_model_jobs set ${set} where id = ${jobId}`),
  );

const recorded = (jobId: string, keyList: string[]) =>
  update(
    jobId,
    sql`manifest = ${JSON.stringify(MANIFEST)}::jsonb, part_keys = ${JSON.stringify(keyList)}::jsonb`,
  );

describe('the conversion of an uploaded model', () => {
  it('stores each part under the project and notes the manifest on the job', async () => {
    const job = await requested();

    await deliver(job);

    const found = await state(job.attachmentId);
    expect(found).toMatchObject({ status: 'succeeded', manifest: MANIFEST });
    const own = `t/${IDS.tenantA}/${IDS.projectA1}/stored/model-${job.jobId}-`;
    expect(found?.partKeys).toEqual([expect.stringContaining(own), expect.stringContaining(own)]);
    for (const [index, key] of (found?.partKeys ?? []).entries()) {
      await expect(storage.readBytes(key, 100)).resolves.toEqual(PARTS[index]);
      await expect(storage.head(key)).resolves.toMatchObject({ contentType: GLB_CONTENT_TYPE });
    }
  });

  it('keeps the parts when the sweep of unused protected files passes', async () => {
    const job = await requested();
    await deliver(job);
    const partKeys = (await state(job.attachmentId))?.partKeys ?? [];
    const tomorrow = () => new Date(Date.now() + 48 * 3_600_000);

    await sweepProtectedOrphans(
      {
        storage,
        runtime: Object.assign(new SystemAttachmentRuntime(), { now: tomorrow }),
        logger: { info: log, warn: log },
        tenants: {
          tenantExists: () => Promise.resolve(true),
          holdsAnyTenant: () => Promise.resolve(true),
        },
        // No file row names a part: the sweep must not even ask.
        protectedFiles: { statusOfKey: () => Promise.resolve(undefined) },
      },
      { dryRun: false },
    );

    for (const key of partKeys) await expect(storage.head(key)).resolves.toBeDefined();
  });

  it.each<ModelFailure>(['SOURCE_UNREADABLE', 'NOTHING_TO_DRAW', 'TOO_LARGE', 'TIME_LIMIT'])(
    'ends the job on %s and stores nothing',
    async (code) => {
      const job = await requested();
      convertModel = () => Promise.reject(new ModelError(code));

      await expect(deliver(job)).rejects.toThrow();

      expect(await state(job.attachmentId)).toMatchObject({
        status: 'failed',
        failureCode: code,
        manifest: null,
      });
    },
  );

  it('keeps the job for another try when the converter was stopped', async () => {
    const job = await requested();
    convertModel = () => Promise.reject(new ModelError('INTERRUPTED'));

    await expect(deliver(job)).rejects.toThrow();

    expect(await state(job.attachmentId)).toMatchObject({ status: 'queued' });
  });

  it('refuses bytes that are not the ones that were scanned', async () => {
    const job = await requested(new TextEncoder().encode('other'));

    await expect(deliver(job)).rejects.toThrow();

    expect(await state(job.attachmentId)).toMatchObject({ failureCode: 'SOURCE_CHANGED' });
  });
});

describe('the guard of a model job', () => {
  it('takes no job for a file that is not a model', async () => {
    expect(await sqlStateOf(requested(SOURCE, 'application/pdf'))).toBe('MJ001');
  });

  it('records only objects made for the job, one for each part', async () => {
    const job = await requested();
    const own = `t/${IDS.tenantA}/${IDS.projectA1}/stored/model-${job.jobId}-a-`;

    // Another file of the project, a climb out of the prefix, and too few keys.
    expect(await sqlStateOf(recorded(job.jobId, [`${own}0`, job.key]))).toBe('MJ003');
    expect(await sqlStateOf(recorded(job.jobId, [`${own}0`, `${own}/../../secret`]))).toBe('MJ003');
    expect(await sqlStateOf(recorded(job.jobId, [`${own}0`]))).toBe('MJ003');
    await recorded(job.jobId, [`${own}0`, `${own}1`]);
  });

  it('keeps the file and the parts of a job', async () => {
    const job = await requested();
    await deliver(job);

    const other = sql`source_sha256 = ${'ab'.repeat(32)}`;
    expect(await sqlStateOf(update(job.jobId, other))).toBe('MJ002');
    expect(await sqlStateOf(update(job.jobId, sql`manifest = '{}'::jsonb`))).toBe('MJ002');
  });

  it('lets no job succeed without its parts', async () => {
    const job = await requested();

    expect(await sqlStateOf(update(job.jobId, sql`status = 'succeeded'`))).toBe('MJ004');
  });

  it('shows a job to no company without a grant on the record', async () => {
    const job = await requested();
    await deliver(job);

    expect(await state(job.attachmentId, IDS.consultant)).toBeUndefined();
  });
});
