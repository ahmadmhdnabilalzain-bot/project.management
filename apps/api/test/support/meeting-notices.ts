/** Delivers every meeting event, or those asked for, of the outbox to the planner, as the relay and worker would. */
import { notificationSources } from '../../src/modules/notification-sources.js';
import { notificationPlanner } from '../../src/modules/platform/notifications/planner/notification-planner.js';
import type { Database } from '../../src/platform/database/database.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import type { MigratedPostgres } from './migrated-postgres.js';
import { switchesWithOff } from './module-switches.js';

export function meetingNoticeDelivery(
  fixture: MigratedPostgres,
  database: Database,
  tenantId: string,
  projectId: string,
  /** Which events of the outbox are delivered. */
  eventTypes = 'meeting%',
) {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const logger = recordingLogger();
  const consumer = notificationPlanner({
    ...notificationSources(switchesWithOff(), database, logger),
    logger,
  });

  return async (): Promise<void> => {
    const { rows } = await fixture.adminPool.query<{
      id: string;
      event_type: string;
      aggregate_type: string;
      aggregate_id: string;
      payload: Record<string, unknown>;
      actor: { type: 'user'; id: string } | { type: 'system'; id: null };
    }>(
      `select id, event_type, aggregate_type, aggregate_id, payload,
          jsonb_build_object('type', actor_type, 'id', actor_id) as actor
         from outbox_event where event_type like $1 order by seq`,
      [eventTypes],
    );
    for (const event of rows) {
      const envelope = await signedEnvelopeFor(consumer.name, keys, {
        eventId: event.id,
        eventType: event.event_type,
        tenantId,
        projectId,
        aggregateType: event.aggregate_type,
        aggregateId: event.aggregate_id,
        payload: event.payload,
        actor: event.actor,
      });
      await runConsumerDelivery(
        {
          database,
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
