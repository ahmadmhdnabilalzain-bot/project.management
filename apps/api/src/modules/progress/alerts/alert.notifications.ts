/**
 * Notifications of delay alerts: one per person and evaluation, however many alerts it opened. A
 * title names no record and no company. An alert that only asks to watch is an activity; one that
 * is at risk or missed is about a deadline. The record of the notification is the project's alerts
 * as the reader may see them, so its id is the project's.
 */
import { progressAlertRunRecordedV1 } from '@pm/contracts';
import type { AlertSeverity } from '@pm/progress';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { ConsumedEvent } from '../../../platform/events/consumers/handler.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type {
  NotificationRecipient,
  RecipientResolver,
} from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { type AlertedSubject, isTold, type PartyTypeKey } from './alert-audience.js';
import { alertReaders } from './alert-readers.js';
import { AlertRepository } from './alert.repository.js';

function peopleOf(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
  severities: readonly AlertSeverity[],
  /** Somebody told of an alert of one of these is left out: they get that notification instead. */
  toldElsewhere: readonly AlertSeverity[] = [],
): RecipientResolver {
  const seatOf = seatReader(logger);
  const alerts = new AlertRepository();
  const readers = alertReaders(database);

  return async ({ tx, event }) => {
    const { tenantId, projectId } = event.envelope;
    if (projectId === null) throw new Error('A delay alert event names no project.');
    const { run_at: runAt } = progressAlertRunRecordedV1.payload.parse(event.payload);
    const run = (await alerts.toldAt(tx, projectId, new Date(runAt))).filter(
      (alert) => severities.includes(alert.severity) || toldElsewhere.includes(alert.severity),
    );
    if (!run.some((alert) => severities.includes(alert.severity))) return [];
    const subcontractors = new Set<string>();
    for (const orgId of new Set(run.flatMap((alert) => alert.responsibleOrgId ?? []))) {
      if (await alerts.isSubcontractor(tx, projectId, orgId)) subcontractors.add(orgId);
    }
    const subjects = run.map((alert): AlertedSubject & (typeof run)[number] => ({
      ...alert,
      bySubcontractor: subcontractors.has(alert.responsibleOrgId ?? ''),
    }));
    // The activities are read once for the whole run, not once per person and alert.
    const readerOf = await readers(tenantId, projectId);
    const told: NotificationRecipient[] = [];
    // In turn: the delivery holds one connection.
    for (const person of await alerts.seatedPeople(tx, projectId)) {
      const { userId, organisationId } = person;
      const seat = await seatOf(tx, { tenantId, userId, projectId });
      if (seat?.principal.orgId !== organisationId) continue;
      const roles = seat.principal.assignments.map((assignment) => assignment.roleId);
      const partyType = seat.principal.partyTypeId as PartyTypeKey;
      const viewer = { organisationId, partyType, roles };
      const maySee = await readerOf(seat.principal);
      const theirs = subjects.filter((subject) => isTold(viewer, subject) && maySee(subject));
      if (theirs.some((subject) => toldElsewhere.includes(subject.severity))) continue;
      if (theirs.length > 0) told.push({ userId, organisationId });
    }
    return told;
  };
}

const content = (event: ConsumedEvent) => {
  const { projectId } = event.envelope;
  if (projectId === null) throw new Error('A delay alert event names no project.');
  return { record: { type: 'progress_alert', id: projectId }, params: {} };
};

export function progressAlertNotifications(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
) {
  const of = (
    flag: 'late' | 'watch',
    severities: readonly AlertSeverity[],
    toldElsewhere?: readonly AlertSeverity[],
  ): RecipientResolver => {
    const people = peopleOf(database, logger, severities, toldElsewhere);
    return (input) =>
      progressAlertRunRecordedV1.payload.parse(input.event.payload)[flag]
        ? people(input)
        : Promise.resolve([]);
  };

  const LATE: readonly AlertSeverity[] = ['at_risk', 'missed'];
  const watch = defineNotificationType({
    typeKey: 'progress.delay_watch',
    class: 'activity',
    urgency: 'normal',
    eventName: progressAlertRunRecordedV1.type,
    params: {},
    messages: {
      en: { title: 'Work is slipping behind its planned date' },
      ar: { title: 'أعمال بدأت تتأخر عن موعدها المخطط' },
    },
    reason: 'project_team',
    recipients: of('watch', ['watch'], LATE),
    content,
  });

  const late = defineNotificationType({
    typeKey: 'progress.delay_alert',
    class: 'deadline',
    urgency: 'normal',
    eventName: progressAlertRunRecordedV1.type,
    params: {},
    messages: {
      en: { title: 'A planned date is at risk or has been missed' },
      ar: { title: 'موعد مخطط معرّض للخطر أو فات' },
    },
    reason: 'project_team',
    recipients: of('late', LATE),
    content,
  });

  return [watch, late];
}
