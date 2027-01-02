/** Delivers the progress events of the outbox to the series consumer, as relay and worker would. */
import type pg from 'pg';
import { progressSeriesConsumer } from '../../src/modules/progress/series/series.consumer.js';
import type { Database } from '../../src/platform/database/database.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';

export async function deliverProgressEvents(target: {
  readonly adminPool: pg.Pool;
  readonly database: Database;
}): Promise<string[]> {
  const consumer = progressSeriesConsumer();
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const { rows } = await target.adminPool.query<{
    id: string;
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
    actor_id: string;
    tenant_id: string;
    project_id: string;
  }>(
    `select id, tenant_id, project_id, event_type, aggregate_type, aggregate_id, payload, actor_id
       from outbox_event where event_type like 'progress.%' order by seq`,
  );
  const outcomes: string[] = [];
  for (const event of rows) {
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: event.event_type,
      // As stored: a producer that stores none must fail here as it would in the worker.
      tenantId: event.tenant_id,
      projectId: event.project_id,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: { type: 'user', id: event.actor_id },
    });
    outcomes.push(
      await runConsumerDelivery(
        {
          database: target.database,
          keys: keys.verifyOnly(),
          clock: { now: () => new Date() },
          logger: recordingLogger(),
        },
        consumer,
        envelope,
      ),
    );
  }
  return outcomes;
}
