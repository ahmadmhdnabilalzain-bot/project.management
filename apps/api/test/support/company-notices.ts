import type { Pool } from 'pg';
import { createNotificationTypeRegistry } from '../../src/modules/platform/notifications/domain/notification-type.js';
import { createRecordDescribers } from '../../src/modules/platform/notifications/domain/record-describers.js';
import { notificationPlanner } from '../../src/modules/platform/notifications/planner/notification-planner.js';
import {
  companyAdministratorInvitedNotification,
  companyInvitationRenewedNotification,
  companyReinstatedNotification,
  companySuspendedNotification,
  describeAppointments,
  describeCompanies,
  projectSeatRemovedByHostNotification,
} from '../../src/modules/tenancy/tenancy.notifications.js';
import type { Database } from '../../src/platform/database/database.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventMetrics } from '../../src/platform/events/observability/ports.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { recordingLogger, signedEnvelopeFor } from '../events/support.js';
import { switchesWithOff } from './module-switches.js';

/**
 * Delivers every notice about a company the way the worker does: the real planner, on the
 * signed event as it was written to the outbox.
 */
export async function deliverCompanyNotices(
  { admin, database }: { admin: Pool; database: Database },
  organisationId: string,
): Promise<void> {
  const { rows } = await admin.query<{
    id: string;
    tenant_id: string;
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
    actor_id: string;
    project_id: string | null;
  }>(
    `select id, tenant_id, event_type, aggregate_type, aggregate_id, payload, actor_id,
            project_id
       from outbox_event
      where payload->>'organisation_id' = $1
        and event_type in ('company.administrator_invited.v1', 'company.invitation_renewed.v1',
                           'project_member.removed_by_host.v1',
                           'participant.suspended.v1', 'participant.reinstated.v1')`,
    [organisationId],
  );
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const logger = recordingLogger();
  const consumer = notificationPlanner({
    types: createNotificationTypeRegistry([
      companyAdministratorInvitedNotification,
      companyInvitationRenewedNotification,
      companySuspendedNotification,
      companyReinstatedNotification,
      projectSeatRemovedByHostNotification,
    ]),
    describers: createRecordDescribers(
      ['organisation'],
      [
        ['organisation', describeCompanies(database)],
        ['participant', describeAppointments(database)],
      ],
    ),
    switches: switchesWithOff(),
    logger,
    metrics: new InMemoryEventMetrics(),
  });
  for (const event of rows) {
    const envelope = await signedEnvelopeFor(consumer.name, keys, {
      eventId: event.id,
      eventType: event.event_type,
      tenantId: event.tenant_id,
      projectId: event.project_id,
      aggregateType: event.aggregate_type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
      actor: { type: 'user', id: event.actor_id },
    });
    await runConsumerDelivery(
      { database, keys: keys.verifyOnly(), clock: { now: () => new Date() }, logger },
      consumer,
      envelope,
    );
  }
}
