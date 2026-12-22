import { createHash } from 'node:crypto';
import { documentCanonicalCopyRequestedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  canonicalCopyConsumer,
  type CanonicalCopyDependencies,
} from '../../src/platform/documents/jobs/canonical-copy.consumer.js';
import {
  readCanonicalCopy,
  requestCanonicalCopy,
} from '../../src/platform/documents/jobs/request-canonical-copy.js';
import {
  OverlayError,
  type OverlayErrorCode,
} from '../../src/platform/documents/overlay/errors.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';

// The worker's job: read the stored upload, make its canonical copy, file it on the same record.
// The compositor is a stand-in here; its own tests run the real one.

const SOURCE = new TextEncoder().encode('%PDF source');
const COPY = new TextEncoder().encode('%PDF canonical copy');
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');
const storage = new InMemoryObjectStorage();
const logged: string[] = [];
const log = (fields: unknown, message: string) => {
  logged.push(JSON.stringify({ fields, message }));
};
let compose: () => Promise<{ canonical: Uint8Array; hiddenLayers: number }>;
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

const dependencies: CanonicalCopyDependencies = {
  compositor: { canonicalize: () => compose() },
  storage,
  maxSourceBytes: 1024,
};

/** A scanned upload of the contractor, its bytes stored, and its copy asked for. */
async function requested(stored: Uint8Array = SOURCE) {
  compose = () => Promise.resolve({ canonical: COPY, hiddenLayers: 2 });
  const recordId = newId();
  const attachmentId = newId();
  await fixture.createNote(IDS.contractor, recordId);
  const prefix = `t/${IDS.tenantA}/${IDS.projectA1}`;
  const key = `${prefix}/stored/protected-${attachmentId}`;
  storage.simulateUpload(key, stored, 'application/pdf');
  const jobId = await fixture.asParty(IDS.contractor, async (tx) => {
    await tx.execute(sql`
      insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
        uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
      values (${attachmentId}, ${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE}, ${recordId},
        ${IDS.user}, ${IDS.contractor}, 'plan.pdf', 'application/pdf', ${SOURCE.length},
        ${`${prefix}/pending/protected-${attachmentId}`})`);
    await tx.execute(sql`update grt_attachments set status = 'quarantined', sha256 = ${sha(SOURCE)},
      storage_key = ${key} where id = ${attachmentId}`);
    await tx.execute(sql`update grt_attachments set status = 'clean' where id = ${attachmentId}`);
    const asked = await requestCanonicalCopy(tx, new Outbox(), {
      projectId: IDS.projectA1,
      recordType: SAMPLE_RECORD_TYPE,
      recordId,
      attachmentId,
      orgId: IDS.contractor,
      sourceSha256: sha(SOURCE),
    });
    return asked.jobId;
  });
  return { jobId, attachmentId, recordId, copyKey: `${prefix}/stored/protected-${jobId}` };
}

/** Delivers the job's event as the relay would, signed. */
async function deliver(job: { jobId: string; attachmentId: string }) {
  const consumer = canonicalCopyConsumer(dependencies);
  const envelope = await signEnvelope(
    {
      eventId: crypto.randomUUID(),
      eventType: documentCanonicalCopyRequestedV1.type,
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'document_job',
      aggregateId: job.jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-copy',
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

const stateOf = (attachmentId: string) =>
  fixture.asParty(IDS.contractor, (tx) => readCanonicalCopy(tx, attachmentId));

const filesOf = async (recordId: string) =>
  (
    await fixture.postgres.adminPool.query<Record<string, unknown>>(
      `select origin, status, sha256, storage_key, uploaded_org_id, size_bytes::int as size
       from grt_attachments where record_id = $1 order by origin`,
      [recordId],
    )
  ).rows;

describe('the canonical copy job', () => {
  it('files the copy on the same record, for the same company, with its hash', async () => {
    const job = await requested();

    expect(await deliver(job)).toBe('applied');

    expect(await stateOf(job.attachmentId)).toMatchObject({
      status: 'succeeded',
      hiddenLayers: 2,
      resultAttachmentId: job.jobId,
      resultSha256: sha(COPY),
    });
    expect(await filesOf(job.recordId)).toEqual([
      {
        origin: 'generated',
        status: 'clean',
        sha256: sha(COPY),
        storage_key: job.copyKey,
        uploaded_org_id: IDS.contractor,
        size: COPY.length,
      },
      expect.objectContaining({ origin: 'uploaded', sha256: sha(SOURCE) }),
    ]);
    expect(storage.read(job.copyKey)).toEqual(COPY);
    expect(await deliver(job)).toBe('duplicate');
  });

  it.each<OverlayErrorCode>(['SOURCE_ENCRYPTED', 'MEMORY_LIMIT'])(
    'ends the job when the file is refused (%s), and stores nothing',
    async (code) => {
      const job = await requested();
      compose = () => Promise.reject(new OverlayError(code));

      await expect(deliver(job)).rejects.toThrow();

      expect(await stateOf(job.attachmentId)).toMatchObject({
        status: 'failed',
        failureCode: code,
      });
      expect(await filesOf(job.recordId)).toHaveLength(1);
      expect(storage.read(job.copyKey)).toBeUndefined();
    },
  );

  it('leaves the job to be retried when the processing was interrupted', async () => {
    const job = await requested();
    compose = () => Promise.reject(new OverlayError('INTERRUPTED'));

    await expect(deliver(job)).rejects.toThrow();

    expect(await stateOf(job.attachmentId)).toMatchObject({
      status: 'queued',
      failureCode: 'INTERRUPTED',
    });
    compose = () => Promise.resolve({ canonical: COPY, hiddenLayers: 0 });
    expect(await deliver(job)).toBe('applied');
  });

  it('refuses bytes that are not the ones that were scanned', async () => {
    const job = await requested(new TextEncoder().encode('%PDF another'));

    await expect(deliver(job)).rejects.toThrow();

    expect(await stateOf(job.attachmentId)).toMatchObject({
      status: 'failed',
      failureCode: 'SOURCE_CHANGED',
    });
  });
});
