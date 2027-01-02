/** The worker's turn on the documents a decision asked for, for tests of the real routes. */
import { randomUUID } from 'node:crypto';
import { documentRenderRequestedV1 } from '@pm/contracts';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { documentRenderConsumer } from '../../src/platform/documents/jobs/document-render.consumer.js';
import type { InMemoryDocumentRenderer } from '../../src/platform/documents/renderer/index.js';
import { systemClock } from '../../src/platform/events/clock.js';
import type { ConsumerDefinition } from '../../src/platform/events/consumers/define-consumer.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import type { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { type GrantsFixture, IDS } from '../grants/grants-fixture.js';

export interface RenderWorker {
  readonly storage: InMemoryObjectStorage;
  readonly renderer: InMemoryDocumentRenderer;
  /** The bytes of the canonical copy the stamp is drawn on. */
  readonly copy: Uint8Array;
}

/** One job, delivered as the relay would. */
export async function deliverJob(
  fixture: GrantsFixture,
  consumer: ConsumerDefinition,
  event: {
    readonly eventType: string;
    readonly aggregateId: string;
    readonly payload: { readonly job_id: string; readonly org_id: string };
  },
): Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const envelope = await signEnvelope(
    {
      ...event,
      eventId: randomUUID(),
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'document_job',
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-worker',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: event.payload.org_id },
      rulePackVersion: null,
    },
    keys,
  );
  const quiet = () => undefined;
  await runConsumerDelivery(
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

/** The worker's turn: the jobs the decision asked for, each delivered as the relay would. */
export async function renderAsked(
  fixture: GrantsFixture,
  run: (text: string, values: unknown[]) => Promise<{ rows: object[] }>,
  { storage, renderer, copy }: RenderWorker,
): Promise<void> {
  const copies = await run(
    `select storage_key from grt_attachments
      where id in (select result_attachment_id from grt_document_jobs)`,
    [],
  );
  for (const { storage_key: key } of copies.rows as { storage_key: string }[]) {
    storage.simulateUpload(key, copy, 'application/pdf');
  }
  const { rows } = await run(
    `select id, requested_org_id from grt_document_render_jobs where status = 'queued'`,
    [],
  );
  const consumer = documentRenderConsumer({
    renderer,
    storage,
    // The real compositor and renderer draw together in `document-render.consumer`.
    compositor: {
      pageFrames: () => Promise.resolve([{ width: 2384, height: 1684 }]),
      compose: ({ canonical }) => Promise.resolve(new Uint8Array([...canonical, 1])),
    },
    maxSourceBytes: 1024,
    audit: new AuditWriter(),
  });
  for (const job of rows as { id: string; requested_org_id: string }[]) {
    await deliverJob(fixture, consumer, {
      eventType: documentRenderRequestedV1.type,
      aggregateId: job.id,
      payload: { job_id: job.id, org_id: job.requested_org_id },
    });
  }
}
