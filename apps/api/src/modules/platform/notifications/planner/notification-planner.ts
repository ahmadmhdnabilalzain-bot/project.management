import {
  type ConsumerDefinition,
  defineConsumer,
} from '../../../../platform/events/consumers/define-consumer.js';
import type { HandlerContext } from '../../../../platform/events/consumers/handler.js';
import type { EventLogger, EventMetrics } from '../../../../platform/events/observability/ports.js';
import { NOTIFICATION_CLASSES, type NotificationLocale } from '../domain/notification-class.js';
import type { NotificationTypeRegistry } from '../domain/notification-type.js';
import {
  activeUserLocales,
  insertNotification,
  mutedInApp,
} from '../persistence/planner.repository.js';
import type { RecordDescribers } from '../ports.js';
import { type Candidate, candidatesOf, mergeByRecipient } from './candidates.js';

export const PLANNER_CONSUMER_NAME = 'notifications.planner';

export const PLANNER_METRICS = {
  planned: 'notification_planned_total',
  suppressed: 'notification_suppressed_total',
} as const;

/** A `describe` port opens its own transaction while the delivery holds one, so few at once. */
const CONCURRENCY = 2;

export interface PlannerDependencies {
  readonly types: NotificationTypeRegistry;
  readonly describers: RecordDescribers;
  readonly logger: EventLogger;
  readonly metrics?: EventMetrics;
}

type Suppression = 'inactive_recipient' | 'muted' | 'no_describer' | 'authz_denied';

/** Why this person gets nothing, or `undefined` when they do. Throws when it cannot be known. */
async function suppression(
  { describers }: PlannerDependencies,
  candidate: Candidate,
  tenantId: string,
  locale: NotificationLocale | undefined,
): Promise<Suppression | undefined> {
  if (locale === undefined) {
    return 'inactive_recipient';
  }
  const { record } = candidate.content;
  const describe = describers.get(record.type);
  if (describe === undefined) {
    return 'no_describer';
  }
  const seen = await describe({ ...candidate.recipient, tenantId, locale }, [record]);
  return seen.get(record.id) ? undefined : 'authz_denied';
}

async function plan(deps: PlannerDependencies, { tx, event }: HandlerContext): Promise<void> {
  const { eventId, eventType, tenantId, projectId } = event.envelope;
  const candidates = await candidatesOf(deps.types.forEvent(eventType), tx, event);
  if (candidates.length === 0) {
    return;
  }
  const userIds = [...new Set(candidates.map((candidate) => candidate.recipient.userId))];
  const locales = await activeUserLocales(tx, userIds);
  const muted = await mutedInApp(
    tx,
    userIds,
    candidates.map((candidate) => candidate.type.class),
  );
  const suppressed = (reason: Suppression) =>
    deps.metrics?.increment(PLANNER_METRICS.suppressed, { reason });
  const unknownTypes = new Set<string>();

  const wanted = candidates.filter(({ type, recipient }) => {
    const off =
      !NOTIFICATION_CLASSES[type.class].inAppLocked &&
      muted.has(`${recipient.userId}:${type.class}`);
    if (off) suppressed('muted');
    return !off;
  });
  for (const candidate of mergeByRecipient(wanted)) {
    const { type, recipient, content, reasons } = candidate;
    const reason = await suppression(deps, candidate, tenantId, locales.get(recipient.userId));
    if (reason !== undefined) {
      suppressed(reason);
      if (reason === 'no_describer' && !unknownTypes.has(content.record.type)) {
        unknownTypes.add(content.record.type);
        deps.logger.warn(
          { recordType: content.record.type },
          'notification not planned: no describer for this record type',
        );
      }
      continue;
    }
    const inserted = await insertNotification(tx, {
      tenantId,
      projectId,
      ownerOrgId: recipient.organisationId,
      recipientUserId: recipient.userId,
      eventId,
      typeKey: type.typeKey,
      class: type.class,
      urgency: type.urgency,
      recordType: content.record.type,
      recordId: content.record.id,
      params: content.params,
      reasons: [...reasons],
      groupKey: `${content.record.type}:${content.record.id}`,
    });
    if (inserted) {
      deps.metrics?.increment(PLANNER_METRICS.planned, { type: type.typeKey, class: type.class });
    }
  }
}

/**
 * The only writer of notification rows (ADR-0015 slice 2). It plans from a verified event, in
 * that event's tenant and project, and only for people who may see the record now. The worker
 * registers the consumer it returns.
 */
export function notificationPlanner(deps: PlannerDependencies): ConsumerDefinition {
  return defineConsumer({
    name: PLANNER_CONSUMER_NAME,
    subscribes: deps.types.eventTypes,
    projectBound: deps.types.eventTypes,
    ordering: 'none',
    runAs: { systemCapability: 'notifications.plan' },
    concurrency: CONCURRENCY,
    handler: (context) => plan(deps, context),
  });
}
