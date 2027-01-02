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
  askForModelAgain,
  MAX_MODEL_REQUESTS,
  readModelJob,
  requestModelConversion,
} from '../../src/platform/documents/jobs/request-model-conversion.js';
import { ModelError, type ModelFailure } from '../../src/platform/documents/model/ifc-converter.js';
import { SystemAttachmentRuntime } from '../../src/modules/attachments/attachment.runtime.js';
import { sweepProtectedOrphans } from '../../src/modules/attachments/attachment.orphan-sweep.js';
import { SweeperOrphanLookup } from '../../src/modules/attachments/sweeper/orphan-lookup.store.js';
import type { Database } from '../../src/platform/database/database.js';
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
let sweeper: Database;

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 2 });
  sweeper = fixture.postgres.createSweeperDatabase(1);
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
async function deliver(job: { jobId: string; attachmentId: string }, aggregateVersion = 1) {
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
      aggregateVersion,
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
    const own = `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-model-${job.jobId}-`;
    expect(found?.partKeys).toEqual([expect.stringContaining(own), expect.stringContaining(own)]);
    for (const [index, key] of (found?.partKeys ?? []).entries()) {
      await expect(storage.readBytes(key, 100)).resolves.toEqual(PARTS[index]);
      await expect(storage.head(key)).resolves.toMatchObject({ contentType: GLB_CONTENT_TYPE });
    }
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

const prefix = (project: string = IDS.projectA1) => `t/${IDS.tenantA}/${project}/stored/`;

/** The attachment sweeper's own pass, two days on, under its own database login. */
async function sweep() {
  const lookup = new SweeperOrphanLookup(sweeper);
  const later = Object.assign(new SystemAttachmentRuntime(), {
    now: () => new Date(Date.now() + 48 * 3_600_000),
  });
  await sweepProtectedOrphans(
    {
      storage,
      runtime: later,
      logger: { info: log, warn: log },
      tenants: lookup,
      protectedFiles: lookup,
    },
    { dryRun: false },
  );
}

const exists = (key: string) =>
  storage.head(key).then(
    (found) => found !== undefined,
    () => false,
  );
const converted = async () => {
  const job = await requested();
  await deliver(job);
  return { job, partKeys: (await state(job.attachmentId))?.partKeys ?? [] };
};

describe('the orphan sweep and the parts of models', () => {
  it('keeps every part a job names, and removes what no job names', async () => {
    const { job, partKeys } = await converted();
    // What an attempt that never recorded its parts leaves, here and seen from another project.
    const stray = `${prefix()}protected-model-${job.jobId}-${newId()}-0`;
    const elsewhere = partKeys[0]?.replace(prefix(), prefix(IDS.projectA2)) ?? '';
    for (const key of [stray, elsewhere]) storage.simulateUpload(key, SOURCE, GLB_CONTENT_TYPE);

    await sweep();

    expect(await Promise.all(partKeys.map(exists))).toEqual([true, true]);
    expect(await Promise.all([stray, elsewhere].map(exists))).toEqual([false, false]);
  });
});

const askAgain = (attachmentId: string, party: string = IDS.contractor) =>
  fixture.asParty(party, (tx) =>
    askForModelAgain(tx, new Outbox(), {
      projectId: IDS.projectA1,
      attachmentId,
      orgId: party,
    }),
  );

describe('asking for a model again', () => {
  it('converts a failed file again', async () => {
    const job = await requested();
    convertModel = () => Promise.reject(new ModelError('TIME_LIMIT'));
    await expect(deliver(job)).rejects.toThrow();

    expect(await askAgain(job.attachmentId)).toBe(true);

    expect(await state(job.attachmentId)).toMatchObject({
      status: 'queued',
      failureCode: null,
      requests: 2,
    });
    convertModel = () => Promise.resolve({ manifest: MANIFEST, parts: PARTS });
    await deliver(job, 2);
    expect(await state(job.attachmentId)).toMatchObject({ status: 'succeeded' });
  });

  it('makes the parts of a ready model anew, and the old ones become unused', async () => {
    const { job, partKeys } = await converted();

    expect(await askAgain(job.attachmentId)).toBe(true);
    await deliver(job, 2);
    const made = (await state(job.attachmentId))?.partKeys ?? [];
    await sweep();

    expect(await Promise.all(made.map(exists))).toEqual([true, true]);
    expect(await Promise.all(partKeys.map(exists))).toEqual([false, false]);
  });

  it('does nothing while the model is being prepared, and stops after five requests', async () => {
    const job = await requested();
    expect(await askAgain(job.attachmentId)).toBe(false);

    const fail = sql`status = 'failed', failure_code = 'TIME_LIMIT'`;
    for (let asked = 2; asked <= MAX_MODEL_REQUESTS; asked += 1) {
      await update(job.jobId, fail);
      expect(await askAgain(job.attachmentId)).toBe(true);
    }
    await update(job.jobId, fail);

    expect(await askAgain(job.attachmentId)).toBe(false);
    expect(await state(job.attachmentId)).toMatchObject({ status: 'failed' });
  });

  it('is nothing another company can do', async () => {
    const { job } = await converted();

    expect(await askAgain(job.attachmentId, IDS.consultant)).toBe(false);
    expect(await state(job.attachmentId)).toMatchObject({ status: 'succeeded', requests: 1 });
  });
});

describe('the guard of a model job', () => {
  it('takes no job for a file that is not a model', async () => {
    expect(await sqlStateOf(requested(SOURCE, 'application/pdf'))).toBe('MJ001');
  });

  it('records only objects made for the job, one for each part', async () => {
    const job = await requested();
    const own = `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-model-${job.jobId}-a-`;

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
    // Parts are let go only by putting the job back in the queue.
    const dropped = sql`manifest = null, part_keys = null`;
    expect(await sqlStateOf(update(job.jobId, dropped))).toBe('MJ002');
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
