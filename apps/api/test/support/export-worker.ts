/**
 * The export job as the worker runs it: the product's consumer, lists, tables and row security,
 * with object storage in memory and a renderer that answers with the page it was given.
 */
import { createHash } from 'node:crypto';
import { exportDatasets } from '../../src/modules/export-datasets.js';
import type { ExportDataset, ExportDatasets } from '../../src/modules/exports/index.js';
import { exportConsumers } from '../../src/modules/exports/register-consumers.js';
import type { Database } from '../../src/platform/database/database.js';
import { deferredDatabase } from '../../src/platform/database/deferred-database.js';
import { deferredDocumentJobs } from '../../src/platform/documents/jobs/deferred-document-jobs.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { switchesWithOff } from './module-switches.js';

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
    transmittals: capped(datasets.transmittals),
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
    const [consumer] = exportConsumers(
      switchesWithOff(),
      deferred,
      documents,
      limited(
        exportDatasets({ database: deferred, logger, policy: {}, clock: systemClock }),
        listLimit,
      ),
    );
    if (consumer === undefined) throw new Error('No export consumer.');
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

  return { storage, run, file };
}
