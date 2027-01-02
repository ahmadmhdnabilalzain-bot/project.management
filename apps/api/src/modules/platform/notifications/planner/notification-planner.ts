import type { ModuleSwitches } from '@pm/contracts';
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
import { mailWanted, planMail } from '../mail/mail-planning.js';
import type { DeferredNotificationMail } from '../mail/mail-settings.js';
import { type Candidate, candidatesOf, mergeByRecipient } from './candidates.js';
import { EVENT_SCOPE_CLASSES } from '../../../../platform/events/consumers/event-scope.js';

export const PLANNER_CONSUMER_NAME = 'notifications.planner';

export const PLANNER_METRICS = {
  planned: 'notification_planned_total',
  suppressed: 'notification_suppressed_total',
} as const;

/** Each delivery also needs the connection of one `describe` call, so few at once. */
const CONCURRENCY = 2;

export interface PlannerDependencies {
  readonly types: NotificationTypeRegistry;
  readonly describers: RecordDescribers;
  readonly switches: Pick<ModuleSwitches, 'isRecordTypeEnabled'>;
  readonly logger: EventLogger;
  readonly metrics?: EventMetrics;
  /** Left out, or unbound: nothing goes by mail. */
  readonly mail?: Pick<DeferredNotificationMail, 'current'>;
}

type Suppression = 'inactive_recipient' | 'muted' | 'module_off' | 'no_describer' | 'authz_denied';

/** Why this person gets nothing, or `undefined` when they do. Throws when it cannot be known. */
async function suppression(
  { describers, switches }: PlannerDependencies,
  candidate: Candidate,
  { tenantId, projectId }: { tenantId: string; projectId: string | null },
  locale: NotificationLocale | undefined,
): Promise<Suppression | undefined> {
  if (locale === undefined) {
    return 'inactive_recipient';
  }
  const { record } = candidate.content;
  if (!switches.isRecordTypeEnabled(record.type)) {
    return 'module_off';
  }
  const describe = describers.get(record.type);
  if (describe === undefined) {
    return 'no_describer';
  }
  const seen = await describe({ ...candidate.recipient, tenantId, locale }, [
    { ...record, projectId },
  ]);
  return seen.get(record.id) ? undefined : 'authz_denied';
}

/** The candidates whose record their person may see now. Each record is asked about once. */
async function visibleCandidates(
  deps: PlannerDependencies,
  candidates: readonly Candidate[],
  event: { tenantId: string; projectId: string | null },
  locales: ReadonlyMap<string, NotificationLocale>,
): Promise<readonly Candidate[]> {
  const answers = new Map<string, Suppression | undefined>();
  const unknownTypes = new Set<string>();
  const visible: Candidate[] = [];
  // In turn: each `describe` takes a connection of its own while the delivery holds one.
  for (const candidate of candidates) {
    const { recipient, content } = candidate;
    const { userId, organisationId } = recipient;
    const key = `${userId}:${organisationId}:${content.record.type}:${content.record.id}`;
    if (!answers.has(key)) {
      const locale = locales.get(recipient.userId);
      answers.set(key, await suppression(deps, candidate, event, locale));
    }
    const reason = answers.get(key);
    if (reason === undefined) {
      visible.push(candidate);
      continue;
    }
    deps.metrics?.increment(PLANNER_METRICS.suppressed, { reason });
    if (reason === 'no_describer' && !unknownTypes.has(content.record.type)) {
      unknownTypes.add(content.record.type);
      deps.logger.warn(
        { recordType: content.record.type },
        'notification not planned: no describer for this record type',
      );
    }
  }
  return visible;
}

type PlannedEvent = HandlerContext['event']['envelope'];

/** The fields a notification and its mail have in common. */
const addressed = ({ eventId, tenantId, projectId }: PlannedEvent, candidate: Candidate) => ({
  tenantId,
  projectId,
  ownerOrgId: candidate.recipient.organisationId,
  recipientUserId: candidate.recipient.userId,
  eventId,
  class: candidate.type.class,
  recordType: candidate.content.record.type,
  recordId: candidate.content.record.id,
});

async function notifyInApp(
  { metrics }: PlannerDependencies,
  { tx, event }: HandlerContext,
  candidates: readonly Candidate[],
): Promise<void> {
  for (const candidate of mergeByRecipient(candidates)) {
    const { type, content, reasons } = candidate;
    const inserted = await insertNotification(tx, {
      ...addressed(event.envelope, candidate),
      typeKey: type.typeKey,
      urgency: type.urgency,
      params: content.params,
      reasons: [...reasons],
      groupKey: `${content.record.type}:${content.record.id}`,
    });
    if (inserted) {
      metrics?.increment(PLANNER_METRICS.planned, { type: type.typeKey, class: type.class });
    }
  }
}

async function notifyByMail(
  { tx, event, emit }: HandlerContext,
  candidates: readonly Candidate[],
): Promise<void> {
  const wanted: Candidate[] = [];
  // In turn: they share the delivery's one connection.
  for (const candidate of candidates) {
    if (await mailWanted(tx, candidate.type.class, candidate.recipient.userId)) {
      wanted.push(candidate);
    }
  }
  for (const candidate of mergeByRecipient(wanted)) {
    await planMail({ tx, emit }, addressed(event.envelope, candidate));
  }
}

async function plan(deps: PlannerDependencies, context: HandlerContext): Promise<void> {
  const { tx, event } = context;
  const { eventType, tenantId, projectId } = event.envelope;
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
  const inApp = new Set(
    candidates.filter(({ type, recipient }) => {
      const off =
        !NOTIFICATION_CLASSES[type.class].inAppLocked &&
        muted.has(`${recipient.userId}:${type.class}`);
      if (off) deps.metrics?.increment(PLANNER_METRICS.suppressed, { reason: 'muted' });
      return !off;
    }),
  );
  // The two channels are separate (ADR-0015 D4): a class muted here may still go by mail.
  const mailOn = Boolean(deps.mail?.current());
  const considered = mailOn ? candidates : [...inApp];
  // Visibility first, then the merge: a record the person may not see must not take with it
  // another one that they may see, nor lend it a reason.
  const visible = await visibleCandidates(deps, considered, { tenantId, projectId }, locales);
  await notifyInApp(
    deps,
    context,
    visible.filter((candidate) => inApp.has(candidate)),
  );
  if (mailOn) {
    await notifyByMail(context, visible);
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
    module: 'notifications',
    subscribes: deps.types.eventTypes,
    // A tenant-wide event (the company register) names no project and is planned without one.
    projectBound: deps.types.eventTypes.filter((type) => EVENT_SCOPE_CLASSES[type] !== 'TEN'),
    ordering: 'none',
    runAs: { systemCapability: 'notifications.plan' },
    concurrency: CONCURRENCY,
    needsSecondConnection: true,
    handler: (context) => plan(deps, context),
  });
}
