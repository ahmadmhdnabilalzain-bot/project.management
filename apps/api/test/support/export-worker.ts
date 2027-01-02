/**
 * The export job as the worker runs it: the product's consumer, lists, tables and row security,
 * with object storage in memory and a renderer that answers with the page it was given.
 */
import { createHash } from 'node:crypto';
import { exportDatasets } from '../../src/modules/export-datasets.js';
import type { ExportDataset, ExportDatasets } from '../../src/modules/exports/index.js';
import { exportConsumer } from '../../src/modules/exports/export.consumer.js';
import { ParticipationRepository } from '../../src/modules/auth-session/index.js';
import type { Database } from '../../src/platform/database/database.js';
import { deferredDatabase } from '../../src/platform/database/deferred-database.js';
import { deferredDocumentJobs } from '../../src/platform/documents/jobs/deferred-document-jobs.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { cleanUpExports } from '../../src/modules/exports/export.cleanup.js';

type Query = (text: string, values: unknown[]) => Promise<{ rows: unknown[] }>;

interface RequestedRow {
  id: string;
  tenant_id: string;
  project_id: string;
  aggregate_id: string;
  aggregate_type: string;
  payload: Record<string, unknown>;
  actor_id: string;
}

/** The product's lists, asked for fewer rows than the format holds. */
function limited(datasets: ExportDatasets, listLimit: number | undefined): ExportDatasets {
  if (listLimit === undefined) return datasets;
  const capped = (dataset: ExportDataset): ExportDataset => ({
    ...dataset,
    read: (seat, request) => dataset.read(seat, { ...request, limit: listLimit }),
  });
  return {
    rfis: capped(datasets.rfis),
    'payment-claims': capped(datasets['payment-claims']),
    'progress-report': capped(datasets['progress-report']),
  };
}

export function exportWorker(query: Query) {
  const storage = new InMemoryObjectStorage();
  const logger = recordingLogger();

  /** Delivers the request of one export, as the relay and the worker would. */
  async function run(
    database: Database,
    jobId: string,
    /** Makes the lists of this run hold no more than this, to reach the refusal of a long one. */
    listLimit?: number,
    /** The most bytes a file of this run may have. */
    maxBytes?: number,
  ): Promise<string> {
    const deferred = deferredDatabase();
    deferred.bind(database);
    const documents = deferredDocumentJobs();
    documents.bind(storage, 10_000_000);
    documents.bindRenderer({
      render: ({ bundle }) => {
        const pdf = new TextEncoder().encode(bundle.indexHtml);
        return Promise.resolve({
          pdf,
          sha256: createHash('sha256').update(pdf).digest('hex'),
          pageCount: 1,
          profile: bundle.archivalProfile,
          rendererVersion: 'stand-in',
        });
      },
    });
    const consumer = exportConsumer({
      database: deferred,
      participations: new ParticipationRepository(),
      datasets: limited(
        exportDatasets({ database: deferred, logger, policy: {}, clock: systemClock }),
        listLimit,
      ),
      renderer: documents.renderer,
      storage: documents.storage,
      audit: new AuditWriter(),
      clock: systemClock,
      ...(maxBytes === undefined ? {} : { maxBytes }),
    });
    const { rows } = await query(
      `select id, tenant_id, project_id, aggregate_id, aggregate_type, payload, actor_id
         from outbox_event
        where event_type = 'document.export_requested.v1' and aggregate_id = $1`,
      [jobId],
    );
    const [event] = rows as RequestedRow[];
    if (event === undefined) throw new Error(`Export ${jobId} was never announced.`);
    const keys = new InMemoryEventKeys();
    keys.rotateTo('k1');
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: 'document.export_requested.v1',
      tenantId: event.tenant_id,
      projectId: event.project_id,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: { type: 'organisation', id: event.actor_id },
    });
    return runConsumerDelivery(
      { database, keys: keys.verifyOnly(), clock: systemClock, logger },
      consumer,
      envelope,
    );
  }

  /** The finished file of a job. */
  function file(jobId: string): Uint8Array {
    const key = storage.keys().find((name) => name.endsWith(`/export-${jobId}`));
    const bytes = key === undefined ? undefined : storage.read(key);
    if (bytes === undefined) throw new Error(`Export ${jobId} has no file.`);
    return bytes;
  }

  /** The cleanup as its job runs it, at a time of the test's choosing. */
  function cleanUp(database: Database, tenantId: string, now = new Date()) {
    const deps = { database, storage, audit: new AuditWriter(), clock: { now: () => now } };
    return cleanUpExports(deps, tenantId, new AbortController().signal);
  }

  return { storage, run, file, cleanUp };
}
