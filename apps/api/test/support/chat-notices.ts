/** The chat events of the outbox, delivered to the planner as the relay and worker would. */
import { notificationSources } from '../../src/modules/notification-sources.js';
import { notificationPlanner } from '../../src/modules/platform/notifications/planner/notification-planner.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { database, run, type Signed, TENANT, PROJECT } from './chat-session.js';
import { switchesWithOff } from './module-switches.js';

interface OutboxRow {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  actor: { type: 'user'; id: string };
}

export async function deliverChatNotices(): Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const logger = recordingLogger();
  const consumer = notificationPlanner({
    ...notificationSources(switchesWithOff(), database, logger),
    logger,
  });
  const { rows } = await run<OutboxRow>(
    `select id, event_type, aggregate_type, aggregate_id, payload,
        jsonb_build_object('type', actor_type, 'id', actor_id) as actor
       from outbox_event where event_type like 'chat.%' order by seq`,
  );
  for (const event of rows) {
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: event.event_type,
      tenantId: TENANT,
      projectId: PROJECT,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: event.actor,
    });
    await runConsumerDelivery(
      { database, keys: keys.verifyOnly(), clock: { now: () => new Date() }, logger },
      consumer,
      envelope,
    );
  }
}

export const noticesOf = async (who: Signed, recordId: string) =>
  (
    await run<{ type_key: string; class: string }>(
      `select type_key, class from notification
        where recipient_user_id = $1 and record_id = $2 order by created_at`,
      [who.person.userId, recordId],
    )
  ).rows;
