import { createHash } from 'node:crypto';
import { documentRenderRequestedV1 } from '@pm/contracts';
import { reviewSheetV1, reviewStampV1 } from '@pm/doc-templates';
import {
  SAMPLE_REVIEW_SHEET_EN,
  SAMPLE_REVIEW_THEME_EN,
} from '@pm/doc-templates/fixtures/review-sheet';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { documentRenderConsumer } from '../../src/platform/documents/jobs/document-render.consumer.js';
import {
  createOverlayCompositor,
  type OverlayCompositor,
} from '../../src/platform/documents/overlay/sandbox.js';
import { deferredDocumentJobs } from '../../src/platform/documents/jobs/deferred-document-jobs.js';
import { requestDocumentRender } from '../../src/platform/documents/jobs/request-document-render.js';
import { rendererUnavailable } from '../../src/platform/documents/renderer/errors.js';
import {
  DocumentContentError,
  type DocumentRenderer,
  InMemoryDocumentRenderer,
} from '../../src/platform/documents/renderer/index.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from '../grants/sample-grt-table.js';
import { rendererFor } from '../support/document-samples.js';
import { buildCompositor } from '../support/overlay-build.js';
import { colourAt, type Picture, RENDERERS } from '../support/overlay-pixels.js';
import { printPages } from '../support/overlay-print.js';
import { type RendererFixture, startRenderer } from '../support/renderer.js';
import { sqlStateOf } from './sql-state.js';

// The worker's job: make the document a record asked for from its snapshot, and file it there.
// The renderer is the port's fake here; the real one is proven in `document-render.renderer`.

const keys = new InMemoryEventKeys();
keys.rotateTo('k1');
const storage = new InMemoryObjectStorage();
const logged: string[] = [];
const log = (fields: unknown, message: string) => {
  logged.push(JSON.stringify({ fields, message }));
};
const fake = new InMemoryDocumentRenderer();
let renderer: Pick<DocumentRenderer, 'render'> = fake;
const unused = () => Promise.reject(new Error('This test draws on no file.'));
let compositor: Pick<OverlayCompositor, 'pageFrames' | 'compose'> = {
  pageFrames: unused,
  compose: unused,
};
let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 2 });
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Reviewer')`,
    [IDS.user, IDS.tenantA],
  );
});

afterAll(async () => {
  await fixture.stop();
});

const request = (recordId: string, causeId: string, comment = 'Attach the test report.') => ({
  projectId: IDS.projectA1,
  recordType: SAMPLE_RECORD_TYPE,
  recordId,
  template: reviewSheetV1,
  causeId,
  causeStepId: newId(),
  orgId: IDS.consultant,
  userId: IDS.user,
  locale: 'en' as const,
  theme: SAMPLE_REVIEW_THEME_EN,
  data: {
    ...SAMPLE_REVIEW_SHEET_EN,
    review: { ...SAMPLE_REVIEW_SHEET_EN.review, outcome: 'approved_with_comments' },
    comments: [{ text: comment, requiresAction: true }],
  },
});

/** A record of the contractor that the consultant reviews, and the sheet the consultant asks for. */
async function requested(comment?: string) {
  const recordId = newId();
  const causeId = newId();
  await fixture.createNote(IDS.contractor, recordId);
  await fixture.asParty(IDS.contractor, (tx) =>
    fixture.grants.grant(
      tx,
      { userId: IDS.user },
      {
        recordType: SAMPLE_RECORD_TYPE,
        recordId,
        orgId: IDS.consultant,
        grantRole: 'reviewer',
      },
    ),
  );
  const asked = await fixture.asParty(IDS.consultant, (tx) =>
    requestDocumentRender(tx, new Outbox(), request(recordId, causeId, comment)),
  );
  return { jobId: asked.jobId, recordId, causeId };
}

async function deliver({ jobId }: { jobId: string }) {
  const consumer = documentRenderConsumer({
    renderer: { render: (input) => renderer.render(input) },
    storage,
    compositor,
    maxSourceBytes: 32 * 1024 * 1024,
    audit: new AuditWriter(),
  });
  const envelope = await signEnvelope(
    {
      eventId: crypto.randomUUID(),
      eventType: documentRenderRequestedV1.type,
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'document_job',
      aggregateId: jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-sheet',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: IDS.consultant },
      rulePackVersion: null,
      payload: { job_id: jobId, org_id: IDS.consultant },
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

const SHEET = { width: 842, height: 595 };
const SQUARE =
  '<div style="position:absolute;left:60pt;top:60pt;width:80pt;height:80pt;background:#000"></div>';

/** A drawing on a record of the contractor, and its stamp asked for by the consultant. */
async function stampRequested(canonical: Uint8Array) {
  const { recordId } = await requested();
  const fileId = newId();
  const sourceKey = `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${fileId}`;
  storage.simulateUpload(sourceKey, canonical, 'application/pdf');
  const sha = createHash('sha256').update(canonical).digest('hex');
  await admin(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       uploaded_org_id, original_filename, declared_content_type, size_bytes, storage_key)
     values ($1, $2, $3, $4, $5, $6, $7, 'A-101.pdf', 'application/pdf', $8, $9)`,
    [
      fileId,
      IDS.tenantA,
      IDS.projectA1,
      SAMPLE_RECORD_TYPE,
      recordId,
      IDS.user,
      IDS.contractor,
      canonical.length,
      `test/protected-${fileId}`,
    ],
  );
  await admin(
    `update grt_attachments set status = 'quarantined', sha256 = $2, storage_key = $3 where id = $1`,
    [fileId, sha, sourceKey],
  );
  await admin(`update grt_attachments set status = 'clean' where id = $1`, [fileId]);
  const asked = await fixture.asParty(IDS.consultant, (tx) =>
    requestDocumentRender(tx, new Outbox(), {
      ...request(recordId, newId()),
      template: reviewStampV1,
      sourceAttachmentId: fileId,
      data: {
        outcome: 'approved_with_comments',
        organisation: 'Meridian Engineering',
        reviewerName: 'Sara Al Mansoori',
        reviewerPosition: 'Resident Engineer',
        reviewedOn: '2026-12-23',
        reviewedAt: '14:05',
        reference: 'DXB1-SUB-0001',
        revision: '1',
        sourceSha256: sha,
        chain: { complete: true },
      },
    }),
  );
  return { jobId: asked.jobId, sourceKey };
}

const admin = (text: string, values: unknown[] = []) =>
  fixture.postgres.adminPool.query<Record<string, unknown>>(text, values).then((r) => r.rows);
const jobOf = async (jobId: string) =>
  (
    await admin(
      `select status, failure_code, failure_detail, result_attachment_id, result_sha256,
         page_count from grt_document_render_jobs where id = $1`,
      [jobId],
    )
  )[0];
const filesOf = (recordId: string) =>
  admin(
    `select id, origin, status, sha256, uploaded_org_id, uploaded_by, original_filename,
       storage_key from grt_attachments where record_id = $1`,
    [recordId],
  );
const eventsOf = async (jobId: string) =>
  (
    await admin(`select event_type from outbox_event where aggregate_id = $1 order by event_type`, [
      jobId,
    ])
  ).map((row) => row['event_type']);
const asParty = (org: string, statement: ReturnType<typeof sql>) =>
  fixture.asParty(org, (tx) => tx.execute(statement));
const stateAs = (org: string, statement: ReturnType<typeof sql>) =>
  sqlStateOf(asParty(org, statement));

describe('asking for a document', () => {
  it('writes the job, its snapshot and its event together', async () => {
    const { jobId } = await requested();

    expect(await jobOf(jobId)).toMatchObject({ status: 'queued', result_sha256: null });
    expect(
      await admin(`select content from grt_document_render_snapshots where job_id = $1`, [jobId]),
    ).toHaveLength(1);
    expect(await eventsOf(jobId)).toEqual(['document.render_requested.v1']);
  });

  it('gives one job however often it is asked for one cause', async () => {
    const { jobId, recordId, causeId } = await requested();

    const again = await fixture.asParty(IDS.consultant, (tx) =>
      requestDocumentRender(tx, new Outbox(), request(recordId, causeId, 'Another comment.')),
    );

    expect(again).toEqual({ jobId, created: false });
    expect(await eventsOf(jobId)).toHaveLength(1);
  });

  it('leaves nothing behind when the act is rolled back', async () => {
    const recordId = newId();
    await fixture.createNote(IDS.consultant, recordId);

    await expect(
      fixture.asParty(IDS.consultant, async (tx) => {
        await requestDocumentRender(tx, new Outbox(), request(recordId, newId()));
        throw new Error('the decision failed');
      }),
    ).rejects.toThrow('the decision failed');

    expect(
      await admin(`select id from grt_document_render_jobs where record_id = $1`, [recordId]),
    ).toEqual([]);
  });

  it('lets the act happen on data the template refuses, and fails the document', async () => {
    const recordId = newId();
    await fixture.createNote(IDS.consultant, recordId);
    const bad = { ...request(recordId, newId()), data: { project: {} } };

    const { jobId } = await fixture.asParty(IDS.consultant, (tx) =>
      requestDocumentRender(tx, new Outbox(), bad),
    );
    await expect(deliver({ jobId })).rejects.toThrow();

    expect(await jobOf(jobId)).toMatchObject({
      status: 'failed',
      failure_code: 'DOCGEN_INPUT_INVALID',
    });
  });
});

describe('the render job', () => {
  it('files the sheet on the record with its hash, an audit entry and an event', async () => {
    const job = await requested();

    expect(await deliver(job)).toBe('applied');

    const [file] = await filesOf(job.recordId);
    const stored = storage.read(String(file?.['storage_key']));
    const hash = createHash('sha256')
      .update(stored ?? '')
      .digest('hex');
    expect(file).toMatchObject({
      id: job.jobId,
      origin: 'generated',
      status: 'clean',
      sha256: hash,
      uploaded_org_id: IDS.consultant,
      uploaded_by: IDS.user,
    });
    // Each attempt writes an object of its own, never one named after the job (RULINGS §31).
    expect(file?.['storage_key']).not.toContain(job.jobId);
    expect(file?.['original_filename']).toMatch(/^Submittal Review Sheet .+\.pdf$/);
    expect(await jobOf(job.jobId)).toMatchObject({
      status: 'succeeded',
      result_attachment_id: job.jobId,
      result_sha256: hash,
      page_count: 1,
    });
    expect(await eventsOf(job.jobId)).toEqual([
      'document.generated.v1',
      'document.render_requested.v1',
    ]);
    expect(
      await admin(
        `select actor_type, record_id from audit_event
          where action = 'document.generated' and record_id = $1`,
        [job.recordId],
      ),
    ).toEqual([{ actor_type: 'system', record_id: job.recordId }]);
    expect(await deliver(job)).toBe('duplicate');
    expect(await filesOf(job.recordId)).toHaveLength(1);
  });

  it('ends a job whose snapshot is gone, and files nothing', async () => {
    const job = await requested();
    await admin(`delete from grt_document_render_snapshots where job_id = $1`, [job.jobId]);

    await expect(deliver(job)).rejects.toThrow();

    expect(await jobOf(job.jobId)).toMatchObject({
      status: 'failed',
      failure_code: 'SOURCE_GONE',
    });
    expect(await filesOf(job.recordId)).toEqual([]);
  });

  it('draws on nothing when the bytes of the source are not the ones that were scanned', async () => {
    const job = await stampRequested(Buffer.from('%PDF the copy that was scanned'));
    storage.simulateUpload(job.sourceKey, Buffer.from('%PDF other bytes'), 'application/pdf');

    await expect(deliver(job)).rejects.toThrow();

    expect(await jobOf(job.jobId)).toMatchObject({
      status: 'failed',
      failure_code: 'SOURCE_CHANGED',
      result_attachment_id: null,
    });
  });

  it('draws on nothing when the source was deleted before the worker came', async () => {
    const job = await stampRequested(Buffer.from('%PDF the copy that was scanned'));
    await admin(
      `update grt_attachments set status = 'deleted'
        where id = (select source_attachment_id from grt_document_render_jobs where id = $1)`,
      [job.jobId],
    );

    await expect(deliver(job)).rejects.toThrow();

    expect(await jobOf(job.jobId)).toMatchObject({
      status: 'failed',
      failure_code: 'SOURCE_GONE',
      result_attachment_id: null,
    });
  });

  it('keeps the job while the renderer is away, and finishes it later', async () => {
    const job = await requested();
    fake.failNextWith(rendererUnavailable('down', { retryable: true }));

    await expect(deliver(job)).rejects.toThrow();

    expect(await jobOf(job.jobId)).toMatchObject({
      status: 'queued',
      failure_code: 'DOCGEN_RENDERER_UNAVAILABLE',
    });
    expect(await deliver(job)).toBe('applied');
    expect(await jobOf(job.jobId)).toMatchObject({ status: 'succeeded', failure_code: null });
  });

  it('waits in a worker that was given no renderer', async () => {
    const job = await requested();
    renderer = deferredDocumentJobs().renderer;

    await expect(deliver(job)).rejects.toThrow();
    renderer = fake;

    expect(await jobOf(job.jobId)).toMatchObject({
      status: 'queued',
      failure_code: 'DOCGEN_RENDERER_UNAVAILABLE',
    });
  });

  it('ends a content error with its field and code point, and prints the text nowhere', async () => {
    const job = await requested('Zebra crossing comment');
    const defect = { kind: 'glyph_missing', field: 'data.comments.0.text', codePoint: 'U+20C3' };
    fake.failNextWith(new DocumentContentError('DOCGEN_GLYPH_MISSING', [defect as never]));
    logged.length = 0;

    await expect(deliver(job)).rejects.toThrow();

    expect(await jobOf(job.jobId)).toMatchObject({
      status: 'failed',
      failure_code: 'DOCGEN_GLYPH_MISSING',
      failure_detail: [defect],
    });
    expect(logged.join('')).not.toContain('Zebra');
    expect(await filesOf(job.recordId)).toEqual([]);
  });

  it('takes over a job whose worker was lost', async () => {
    const job = await requested();
    await admin(
      `update grt_document_render_jobs set status = 'running', lease_token = gen_random_uuid(),
         lease_until = now() - interval '1 second' where id = $1`,
      [job.jobId],
    );

    expect(await deliver(job)).toBe('applied');
  });

  it('leaves a job that another worker holds', async () => {
    const job = await requested();
    await admin(
      `update grt_document_render_jobs set status = 'running', lease_token = gen_random_uuid(),
         lease_until = now() + interval '1 minute' where id = $1`,
      [job.jobId],
    );

    await expect(deliver(job)).rejects.toThrow('DELIVERY_DEFERRED');
    expect(await filesOf(job.recordId)).toEqual([]);
  });
});

describe('who reaches a job and its snapshot', () => {
  const tables = ['grt_document_render_jobs', 'grt_document_render_snapshots'] as const;
  const seen = async (org: string, table: (typeof tables)[number], recordId: string) =>
    (await asParty(org, sql`select 1 from ${sql.identifier(table)} where record_id = ${recordId}`))
      .rows.length;

  it.each(tables)('shows %s only to who holds the record', async (table) => {
    const { recordId } = await requested();

    expect(await seen(IDS.consultant, table, recordId)).toBe(1);
    expect(await seen(IDS.contractor, table, recordId)).toBe(1);
    expect(await seen(IDS.client, table, recordId)).toBe(0);
    expect(await seen(IDS.outsider, table, recordId)).toBe(0);
  });

  it('lets no other holder change a job, and nobody rewrite a snapshot', async () => {
    const { jobId } = await requested();

    expect(
      await stateAs(
        IDS.contractor,
        sql`update grt_document_render_jobs set status = 'failed', failure_code = 'FAILED'
             where id = ${jobId}`,
      ),
    ).toBe('42501');
    for (const statement of [
      sql`update grt_document_render_snapshots set content = '{}' where job_id = ${jobId}`,
      sql`delete from grt_document_render_snapshots where job_id = ${jobId}`,
      sql`delete from grt_document_render_jobs where id = ${jobId}`,
    ]) {
      expect(await stateAs(IDS.consultant, statement)).toBe('42501');
    }
  });

  it('keeps the cause of a job and the file of its result', async () => {
    const other = await requested();
    await deliver(other);
    const job = await requested();
    const sha = 'ab'.repeat(32);
    const change = (set: ReturnType<typeof sql>, id = job.jobId) =>
      stateAs(IDS.consultant, sql`update grt_document_render_jobs set ${set} where id = ${id}`);

    expect(await change(sql`cause_id = gen_random_uuid()`)).toBe('DR002');
    expect(await change(sql`result_sha256 = ${sha}`, other.jobId)).toBe('DR002');
    expect(
      await change(sql`status = 'succeeded', result_attachment_id = ${other.jobId},
        result_sha256 = ${sha}`),
    ).toBe('DR003');
    expect(await change(sql`status = 'succeeded'`)).toBe('DR004');
  });

  it('takes no file of another record to draw on', async () => {
    const other = await requested();
    await deliver(other);
    const recordId = newId();
    await fixture.createNote(IDS.consultant, recordId);

    await expect(
      fixture.asParty(IDS.consultant, (tx) =>
        requestDocumentRender(tx, new Outbox(), {
          ...request(recordId, newId()),
          sourceAttachmentId: other.jobId,
        }),
      ),
    ).rejects.toThrow();
  });

  it('takes no snapshot but that of the job just asked for', async () => {
    const { jobId, recordId } = await requested();
    await deliver({ jobId });

    expect(
      await stateAs(
        IDS.consultant,
        sql`insert into grt_document_render_snapshots
              (job_id, tenant_id, project_id, record_type, record_id, content)
            values (${jobId}, ${IDS.tenantA}, ${IDS.projectA1}, ${SAMPLE_RECORD_TYPE},
              ${recordId}, '{}')`,
      ),
    ).toBe('DR005');
  });

  it('depends on its grant policy: without it an outsider would read', async () => {
    const { recordId } = await requested();
    await admin(`alter policy grt_record_grant on grt_document_render_jobs using (true)`);
    try {
      expect(await seen(IDS.outsider, 'grt_document_render_jobs', recordId)).toBe(1);
    } finally {
      await admin(
        `alter policy grt_record_grant on grt_document_render_jobs using (exists (
           select 1 from record_party_grant g
            where g.tenant_id = grt_document_render_jobs.tenant_id
              and g.record_type = grt_document_render_jobs.record_type
              and g.record_id = grt_document_render_jobs.record_id
              and g.org_id = nullif(current_setting('app.party_org_id', true), '')::uuid))`,
      );
    }
    expect(await seen(IDS.outsider, 'grt_document_render_jobs', recordId)).toBe(0);
  });
});

describe('the render job on the pinned renderer', () => {
  let instance: RendererFixture;
  beforeAll(async () => {
    // The fixture's migration generator (drizzle-kit, a development tool the worker never loads)
    // adds an enumerable `Array.prototype.random`, which the PDF reader refuses to run beside.
    delete (Array.prototype as { random?: unknown }).random;
    instance = await startRenderer();
  }, 600_000);
  afterAll(async () => {
    renderer = fake;
    await (instance as RendererFixture | undefined)?.stop();
  });

  it('stores a PDF/A of a comment as long as a decision allows, with its hash', async () => {
    renderer = rendererFor(instance);
    const job = await requested('Attach the slip resistance report. '.repeat(114).trim());

    expect(await deliver(job)).toBe('applied');

    const [file] = await filesOf(job.recordId);
    const stored = storage.read(String(file?.['storage_key'])) ?? new Uint8Array();
    expect(Buffer.from(stored.slice(0, 5)).toString()).toBe('%PDF-');
    expect(await jobOf(job.jobId)).toMatchObject({
      status: 'succeeded',
      result_sha256: createHash('sha256').update(stored).digest('hex'),
    });
  }, 120_000);

  it('puts the stamp under a drawing and leaves the drawing and its source as they were', async () => {
    renderer = rendererFor(instance);
    const real = createOverlayCompositor({ entry: await buildCompositor('render-stamp') });
    compositor = real;
    const printed = await printPages(instance, [{ ...SHEET, body: SQUARE }]);
    const { canonical } = await real.canonicalize(printed);
    const job = await stampRequested(canonical);

    expect(await deliver(job)).toBe('applied');

    const [made] = await admin(`select * from grt_attachments where id = $1`, [job.jobId]);
    const stamped = storage.read(String(made?.['storage_key'])) ?? new Uint8Array();
    expect(made).toMatchObject({ origin: 'generated', original_filename: 'A-101 (reviewed).pdf' });
    expect(storage.read(job.sourceKey)).toEqual(canonical);
    for (const [name, paint] of Object.entries(RENDERERS)) {
      const before = await paint(canonical, 1);
      const after = await paint(stamped, 1);
      expect(colourAt(after, 100, 100), `${name}: the drawing`).toBe('black');
      // Nothing on the sheet as it was has changed: the stamp is under it.
      expect(after.height, `${name}: taller`).toBeGreaterThan(before.height);
      const ink = (picture: Picture, from: number, to: number) => {
        let count = 0;
        for (let y = from; y < to; y += 1) {
          for (let x = 0; x < picture.width; x += 1) {
            if (colourAt(picture, x, y) !== 'white') count += 1;
          }
        }
        return count;
      };
      expect(ink(after, 0, before.height - 1), `${name}: on the sheet`).toBe(
        ink(before, 0, before.height - 1),
      );
      expect(ink(after, before.height, after.height), `${name}: in the strip`).toBeGreaterThan(500);
    }
  }, 180_000);
});
