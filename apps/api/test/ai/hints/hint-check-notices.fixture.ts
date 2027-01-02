/** Plans the notices of the hint checks, as the worker would. */
import { createNotificationTypeRegistry } from '../../../src/modules/platform/notifications/domain/notification-type.js';
import { createRecordDescribers } from '../../../src/modules/platform/notifications/domain/record-describers.js';
import { notificationPlanner } from '../../../src/modules/platform/notifications/planner/notification-planner.js';
import {
  describeHintChecks,
  HINT_CHECK_RECORD_TYPE,
  hintCheckSuppressedNotification,
} from '../../../src/modules/hints/monitoring/check.notifications.js';
import { InMemoryEventMetrics } from '../../../src/platform/events/observability/ports.js';
import { aiHintCheckSuppressedV1, createModuleSwitches } from '@pm/contracts';
import { deferredDatabase } from '../../../src/platform/database/deferred-database.js';
import { systemClock } from '../../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../../src/platform/events/envelope.js';
import { TENANT, database, keys, run } from './hint-run.fixture.js';

/** The notices of checks that switched themselves off, planned as the worker would. */
export async function deliverCheckNotices(): Promise<void> {
  const workerDatabase = deferredDatabase();
  workerDatabase.bind(database);
  const log = () => undefined;
  const logger = { info: log, warn: log, error: log };
  const planner = notificationPlanner({
    types: createNotificationTypeRegistry([hintCheckSuppressedNotification]),
    describers: createRecordDescribers(
      [HINT_CHECK_RECORD_TYPE],
      [[HINT_CHECK_RECORD_TYPE, describeHintChecks(workerDatabase)]],
    ),
    switches: createModuleSwitches({ name: 'test', disabledModules: () => [] }),
    logger,
    metrics: new InMemoryEventMetrics(),
  });
  const { rows } = await run(
    `select id, aggregate_id, payload from outbox_event
     where tenant_id = $1 and event_type = 'ai_hint_check.suppressed.v1'`,
    [TENANT],
  );
  for (const row of rows as {
    id: string;
    aggregate_id: string;
    payload: Record<string, unknown>;
  }[]) {
    const envelope = await signEnvelope(
      {
        eventId: row.id,
        eventType: aiHintCheckSuppressedV1.type,
        consumer: planner.name,
        tenantId: TENANT,
        projectId: null,
        aggregateType: 'ai_hint_check',
        aggregateId: row.aggregate_id,
        aggregateVersion: 1,
        occurredAt: new Date().toISOString(),
        correlationId: 'req-hints',
        causationId: null,
        traceparent: null,
        tracestate: null,
        actor: { type: 'system', id: null },
        rulePackVersion: null,
        payload: row.payload,
      },
      keys,
    );
    await runConsumerDelivery({ database, keys, clock: systemClock, logger }, planner, envelope, {
      attempt: 1,
    });
  }
}
