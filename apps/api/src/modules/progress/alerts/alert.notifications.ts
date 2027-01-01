/**
 * Notifications of delay alerts. A title names no record and no company. An alert that only asks to
 * watch is an activity; one that is at risk or missed is about a deadline.
 */
import { progressAlertRaisedV1 } from '@pm/contracts';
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
import { isTold, type PartyTypeKey } from './alert-audience.js';
import { alertReaderOf } from './alert.describe-record.js';
import { AlertRepository } from './alert.repository.js';

function peopleOf(database: ScopedDatabase, logger: Pick<EventLogger, 'warn'>): RecipientResolver {
  const seatOf = seatReader(logger);
  const alerts = new AlertRepository();
  const readerOf = alertReaderOf(database);

  return async ({ tx, event }) => {
    const { tenantId, projectId } = event.envelope;
    if (projectId === null) throw new Error('A delay alert event names no project.');
    const { alert_id: alertId } = progressAlertRaisedV1.payload.parse(event.payload);
    const alert = await alerts.find(tx, alertId);
    if (alert === null) return [];
    const subject = {
      subjectType: alert.subjectType,
      responsibleOrgId: alert.responsibleOrgId,
      bySubcontractor:
        alert.responsibleOrgId !== null &&
        (await alerts.isSubcontractor(tx, projectId, alert.responsibleOrgId)),
    };
    const told: NotificationRecipient[] = [];
    // In turn: the delivery holds one connection.
    for (const person of await alerts.seatedPeople(tx, projectId)) {
      const { userId, organisationId } = person;
      const seat = await seatOf(tx, { tenantId, userId, projectId });
      if (seat?.principal.orgId !== organisationId) continue;
      const roles = seat.principal.assignments.map((assignment) => assignment.roleId);
      const partyType = seat.principal.partyTypeId as PartyTypeKey;
      if (!isTold({ organisationId, partyType, roles }, subject)) continue;
      const maySee = await readerOf(seat.principal, projectId);
      if (maySee(alert)) told.push({ userId, organisationId });
    }
    return told;
  };
}

const content = (event: ConsumedEvent) => ({
  record: {
    type: 'progress_alert',
    id: progressAlertRaisedV1.payload.parse(event.payload).alert_id,
  },
  params: {},
});

export function progressAlertNotifications(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
) {
  const everybody = peopleOf(database, logger);
  const of =
    (...severities: AlertSeverity[]): RecipientResolver =>
    (input) => {
      const { severity } = progressAlertRaisedV1.payload.parse(input.event.payload);
      return severities.includes(severity) ? everybody(input) : Promise.resolve([]);
    };

  const watch = defineNotificationType({
    typeKey: 'progress.delay_watch',
    class: 'activity',
    urgency: 'normal',
    eventName: progressAlertRaisedV1.type,
    params: {},
    messages: {
      en: { title: 'Work is slipping behind its planned date' },
      ar: { title: 'أعمال بدأت تتأخر عن موعدها المخطط' },
    },
    reason: 'project_team',
    recipients: of('watch'),
    content,
  });

  const late = defineNotificationType({
    typeKey: 'progress.delay_alert',
    class: 'deadline',
    urgency: 'normal',
    eventName: progressAlertRaisedV1.type,
    params: {},
    messages: {
      en: { title: 'A planned date is at risk or has been missed' },
      ar: { title: 'موعد مخطط معرّض للخطر أو فات' },
    },
    reason: 'project_team',
    recipients: of('at_risk', 'missed'),
    content,
  });

  return [watch, late];
}
