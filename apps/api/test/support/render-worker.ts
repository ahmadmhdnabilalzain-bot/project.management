/**
 * The render jobs as the worker runs them: the product's consumer, tables and row security, with
 * the renderer and object storage in memory.
 */
import { randomUUID } from 'node:crypto';
import { documentRenderRequestedV1 } from '@pm/contracts';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import type { Database } from '../../src/platform/database/database.js';
import { documentRenderConsumer } from '../../src/platform/documents/jobs/document-render.consumer.js';
import { InMemoryDocumentRenderer } from '../../src/platform/documents/renderer/index.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { recordingLogger } from '../events/support.js';

type Query = (text: string, values: unknown[]) => Promise<{ rows: unknown[] }>;

interface Queued {
  readonly id: string;
  readonly tenant_id: string;
  readonly project_id: string;
  readonly requested_org_id: string;
}

export function renderWorker(query: Query) {
  const renderer = new InMemoryDocumentRenderer();
  const storage = new InMemoryObjectStorage();

  async function deliver(database: Database, job: Queued): Promise<void> {
    const keys = new InMemoryEventKeys();
    keys.rotateTo('k1');
    const consumer = documentRenderConsumer({
      renderer,
      storage,
      compositor: {
        pageFrames: () => Promise.reject(new Error('Nothing here is drawn on a file.')),
        compose: () => Promise.reject(new Error('Nothing here is drawn on a file.')),
      },
      maxSourceBytes: 1024,
      audit: new AuditWriter(),
    });
    const envelope = await signEnvelope(
      {
        eventType: documentRenderRequestedV1.type,
        eventId: randomUUID(),
        consumer: consumer.name,
        tenantId: job.tenant_id,
        projectId: job.project_id,
        aggregateId: job.id,
        aggregateType: 'document_job',
        aggregateVersion: 1,
        occurredAt: new Date().toISOString(),
        correlationId: job.id,
        causationId: null,
        traceparent: null,
        tracestate: null,
        actor: { type: 'organisation', id: job.requested_org_id },
        rulePackVersion: null,
        payload: { job_id: job.id, org_id: job.requested_org_id },
      },
      keys,
    );
    await runConsumerDelivery(
      { database, keys, clock: systemClock, logger: recordingLogger() },
      consumer,
      envelope,
    );
  }

  /** Runs every queued job of one template, or those of one record. */
  async function run(database: Database, template: string, recordId?: string): Promise<void> {
    const { rows } = await query(
      `select id, tenant_id, project_id, requested_org_id from grt_document_render_jobs
        where status = 'queued' and template = $1 and ($2::uuid is null or record_id = $2)`,
      [template, recordId ?? null],
    );
    for (const job of rows as Queued[]) await deliver(database, job);
  }

  return { renderer, storage, run };
}
