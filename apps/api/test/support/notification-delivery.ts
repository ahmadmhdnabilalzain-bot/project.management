/** Runs the outbox through the planner the worker runs, for suites that ask who was told. */
import { notificationConsumers } from '../../src/modules/notification-sources.js';
import { deferredDatabase } from '../../src/platform/database/deferred-database.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { IDS, type GrantsFixture } from '../grants/grants-fixture.js';
import { switchesWithOff } from './module-switches.js';

/** One suite's delivery: every event written so far, each once. */
export function notificationDelivery(fixtureOf: () => GrantsFixture): () => Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const delivered = new Set<string>();

  return async () => {
    const fixture = fixtureOf();
    const logger = recordingLogger();
    // The worker binds its pool to the consumers the same way.
    const database = deferredDatabase();
    database.bind(fixture.database);
    const [consumer] = notificationConsumers(logger, switchesWithOff(), database);
    if (consumer === undefined) throw new Error('no planner');
    const { rows } = await fixture.postgres.adminPool.query<{
      id: string;
      event_type: string;
      aggregate_type: string;
      aggregate_id: string;
      payload: Record<string, unknown>;
    }>(
      `select id, event_type, aggregate_type, aggregate_id, payload from outbox_event
        where event_type = any($1) order by occurred_at, id`,
      [consumer.subscribes],
    );
    for (const event of rows) {
      if (delivered.has(event.id)) continue;
      delivered.add(event.id);
      const envelope = await signedEnvelopeFor(consumer.name, keys, {
        eventId: event.id,
        eventType: event.event_type,
        tenantId: IDS.tenantA,
        projectId: IDS.projectA1,
        aggregateType: event.aggregate_type,
        aggregateId: event.aggregate_id,
        payload: event.payload,
      });
      await runConsumerDelivery(
        {
          database: fixture.database,
          keys: keys.verifyOnly(),
          clock: { now: () => new Date() },
          logger,
        },
        consumer,
        envelope,
      );
    }
  };
}
