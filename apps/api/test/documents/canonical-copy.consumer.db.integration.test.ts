import { createHash } from 'node:crypto';
import { documentCanonicalCopyRequestedV1 } from '@pm/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { canonicalCopyReadiness } from '../../src/platform/documents/jobs/canonical-copy-readiness.js';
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
import { sqlStateOf } from './sql-state.js';
import { sweepProtectedOrphans } from '../../src/modules/attachments/attachment.orphan-sweep.js';
import { SystemAttachmentRuntime } from '../../src/modules/attachments/attachment.runtime.js';
import { SubmittalFileRepository } from '../../src/modules/document-control/submittals/submittal-file.repository.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';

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
let compose: () => Promise<{
  canonical: Uint8Array;
  hiddenLayers: number;
  omittedMarks: number;
  pageCount: number;
}>;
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
  outbox: new Outbox(),
};

/** A scanned upload of the contractor, its bytes stored, and its copy asked for. */
async function requested(stored: Uint8Array = SOURCE) {
  compose = () =>
    Promise.resolve({ canonical: COPY, hiddenLayers: 2, omittedMarks: 0, pageCount: 1 });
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
  const before = new Set(storage.keys());
  return { jobId, attachmentId, recordId, before };
}

/** The objects written since the job was asked for. */
const written = (job: { before: ReadonlySet<string> }) =>
  storage.keys().filter((key) => !job.before.has(key));

/** A sweep that runs when every object of the test is old. */
class NextWeek extends SystemAttachmentRuntime {
  override now(): Date {
    return new Date(Date.now() + 7 * 86_400_000);
  }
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
    const [copyKey = ''] = written(job);
    expect(copyKey).toMatch(/\/stored\/protected-[0-9a-f-]{36}$/);
    expect(await filesOf(job.recordId)).toEqual([
      {
        origin: 'generated',
        status: 'clean',
        sha256: sha(COPY),
        storage_key: copyKey,
        uploaded_org_id: IDS.contractor,
        size: COPY.length,
      },
      expect.objectContaining({ origin: 'uploaded', sha256: sha(SOURCE) }),
    ]);
    expect(storage.read(copyKey)).toEqual(COPY);
    // The copy's text is asked for with it, for search; never the upload's.
    const { rows } = await fixture.postgres.adminPool.query(
      'select attachment_id, source_sha256, status from grt_text_jobs where record_id = $1',
      [job.recordId],
    );
    expect(rows).toEqual([
      { attachment_id: job.jobId, source_sha256: sha(COPY), status: 'queued' },
    ]);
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
      expect(written(job)).toEqual([]);
    },
  );

  it('gives a reader no code of the transport when the storage read fails', async () => {
    const job = await requested();
    const read = vi.spyOn(storage, 'readBytes').mockRejectedValueOnce(new Error('store is down'));

    await expect(deliver(job)).rejects.toThrow();
    read.mockRestore();

    const lastFailure = { attachmentId: job.attachmentId, failureCode: 'SERVICE_FAULT' };
    expect(await stateOf(job.attachmentId)).toMatchObject({
      status: 'queued',
      failureCode: lastFailure.failureCode,
    });
    expect(
      await fixture.asParty(IDS.contractor, (tx) => canonicalCopyReadiness(tx, [job.attachmentId])),
    ).toEqual({
      answer: 'working',
      attachmentIds: [job.attachmentId],
      lastFailures: [lastFailure],
    });
  });

  it('leaves the job to be retried when the processing was interrupted', async () => {
    const job = await requested();
    compose = () => Promise.reject(new OverlayError('INTERRUPTED'));

    await expect(deliver(job)).rejects.toThrow();

    expect(await stateOf(job.attachmentId)).toMatchObject({
      status: 'queued',
      failureCode: 'INTERRUPTED',
    });
    compose = () =>
      Promise.resolve({ canonical: COPY, hiddenLayers: 0, omittedMarks: 0, pageCount: 1 });
    expect(await deliver(job)).toBe('applied');
  });

  it('leaves the job to be retried when the processing died', async () => {
    const job = await requested();
    compose = () => Promise.reject(new OverlayError('FAILED'));

    await expect(deliver(job)).rejects.toThrow();

    expect(await stateOf(job.attachmentId)).toMatchObject({
      status: 'queued',
      failureCode: 'FAILED',
    });
  });

  it('does nothing with an upload that was deleted before the job ran', async () => {
    const job = await requested();
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(sql`update grt_attachments set status = 'deleted' where id = ${job.attachmentId}`),
    );

    await expect(deliver(job)).rejects.toThrow();

    const state = await fixture.postgres.adminPool.query(
      `select status, failure_code from grt_document_jobs where id = $1`,
      [job.jobId],
    );
    expect(state.rows).toEqual([{ status: 'failed', failure_code: 'SOURCE_GONE' }]);
    expect(written(job)).toEqual([]);
  });

  /** Makes the next write store its object and then fail, so nothing records it. */
  function loseTheNextAnswer() {
    const put = storage.put.bind(storage);
    const spy = vi.spyOn(storage, 'put').mockImplementationOnce(async (input) => {
      spy.mockRestore();
      await put(input);
      throw new Error('the answer was lost');
    });
  }

  const recordedKey = async (recordId: string) =>
    (await filesOf(recordId)).find((file) => file['origin'] === 'generated')?.['storage_key'];

  it('writes an object of its own at each attempt', async () => {
    const job = await requested();
    loseTheNextAnswer();
    await expect(deliver(job)).rejects.toThrow();
    const [first] = written(job);

    expect(await deliver(job)).toBe('applied');

    expect(written(job)).toHaveLength(2);
    expect(await recordedKey(job.recordId)).not.toBe(first);
  });

  it('keeps the recorded copy when a sweep had already judged an earlier object', async () => {
    const job = await requested();
    loseTheNextAnswer();
    await expect(deliver(job)).rejects.toThrow();
    const [orphan = ''] = written(job);
    let retried = false;

    // The listing is taken; the retry records its copy before the sweep deletes.
    await sweepProtectedOrphans(
      {
        tenants: {
          tenantExists: () => Promise.resolve(true),
          holdsAnyTenant: () => Promise.resolve(true),
        },
        protectedFiles: {
          statusOfKey: async (_scope, key) => {
            if (key !== orphan) return 'clean';
            expect(await deliver(job)).toBe('applied');
            retried = true;
            return undefined;
          },
        },
        storage,
        runtime: new NextWeek(),
        logger: { info: () => undefined, warn: () => undefined },
      },
      { dryRun: false },
    );

    expect(retried).toBe(true);
    expect(storage.read(orphan)).toBeUndefined();
    expect(storage.read(String(await recordedKey(job.recordId)))).toEqual(COPY);
  });

  const retire = (tx: TenantTransaction, attachmentId: string) =>
    new SubmittalFileRepository().retireUpload(tx, attachmentId);

  it('loses its copy together with the upload it was made of', async () => {
    const job = await requested();
    await deliver(job);

    const unchecked = await fixture.asParty(IDS.contractor, (tx) => retire(tx, job.attachmentId));

    expect(unchecked).toEqual([]);
    expect((await filesOf(job.recordId)).map((file) => file['status'])).toEqual([
      'deleted',
      'deleted',
    ]);
  });

  it('records no copy of an upload that is being removed at that moment', async () => {
    const job = await requested();
    let removal: Promise<unknown> = Promise.resolve();
    compose = async () => {
      // The removal holds its transaction open while the job comes to record.
      await new Promise<void>((retired) => {
        removal = fixture.asParty(IDS.contractor, async (tx) => {
          await retire(tx, job.attachmentId);
          retired();
          await new Promise((resolve) => setTimeout(resolve, 1000));
        });
      });
      return { canonical: COPY, hiddenLayers: 0, omittedMarks: 0, pageCount: 1 };
    };

    await expect(deliver(job)).rejects.toThrow();
    await removal;

    expect((await filesOf(job.recordId)).map((file) => file['status'])).toEqual(['deleted']);
  });

  it('keeps the count of marks that the copy leaves out', async () => {
    const job = await requested();
    compose = () =>
      Promise.resolve({ canonical: COPY, hiddenLayers: 0, omittedMarks: 3, pageCount: 1 });

    await deliver(job);

    expect(await stateOf(job.attachmentId)).toMatchObject({ omittedMarks: 3 });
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

const asContractor = (statement: ReturnType<typeof sql>) =>
  sqlStateOf(fixture.asParty(IDS.contractor, (tx) => tx.execute(statement)));

describe('the guard of a result', () => {
  it('never lets a recorded result change', async () => {
    const job = await requested();
    await deliver(job);

    for (const change of [
      sql`result_sha256 = ${sha(SOURCE)}`,
      sql`result_attachment_id = null, result_sha256 = null`,
      sql`hidden_layers = 0`,
      sql`omitted_marks = 9`,
    ]) {
      const statement = sql`update grt_document_jobs set ${change} where id = ${job.jobId}`;
      expect(await asContractor(statement)).toBe('DJ002');
    }
  });

  it('takes no copy but the one made for this job', async () => {
    const other = await requested();
    await deliver(other);
    const job = await requested();

    const borrowed = sql`update grt_document_jobs set status = 'succeeded',
      result_attachment_id = ${other.jobId}, result_sha256 = ${sha(COPY)} where id = ${job.jobId}`;
    const upload = sql`update grt_document_jobs set status = 'succeeded',
      result_attachment_id = ${job.attachmentId}, result_sha256 = ${sha(SOURCE)}
      where id = ${job.jobId}`;
    const hashOnly = sql`update grt_document_jobs set result_sha256 = ${sha(COPY)}
      where id = ${job.jobId}`;

    for (const statement of [borrowed, upload, hashOnly]) {
      expect(await asContractor(statement)).toBe('DJ003');
    }
  });

  it('never says that a job succeeded without its copy', async () => {
    const job = await requested();

    const empty = sql`update grt_document_jobs set status = 'succeeded' where id = ${job.jobId}`;

    expect(await asContractor(empty)).toBe('DJ004');
  });
});
