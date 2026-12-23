/**
 * The notice of a flag (design 03 section 3.10): to the person named on the action, else to the
 * people of the asked company who may report it done. The planner asks again what each may see.
 */
import { meetingActionFlaggedV1 } from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import {
  defineNotificationType,
  type NotificationTypeSpec,
} from '../../platform/notifications/domain/notification-type.js';
import type { NotificationRecipient } from '../../platform/notifications/ports.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { MeetingRepository } from '../meetings/meeting.repository.js';
import { reportsFor } from './actions.access.js';
import { ActionsRepository } from './actions.repository.js';

const actions = new ActionsRepository();
const meetings = new MeetingRepository();

export function meetingActionNotifications(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
) {
  const seatOf = seatReader(logger);

  const asked: NotificationTypeSpec['recipients'] = async ({ tx, event }) => {
    const { tenantId, projectId, actor } = event.envelope;
    if (projectId === null) throw new Error('An action event names no project.');
    const payload = meetingActionFlaggedV1.payload.parse(event.payload);
    const scope = { tenantId, projectId, partyOrgId: payload.acting_org_id };
    const action = await database.withScope(scope, (scoped) =>
      actions.find(scoped, projectId, payload.action_id),
    );
    // Reported done or accepted since: the flag is outdated and tells nobody.
    if (action?.flaggedAt == null) return [];
    const users =
      action.assigneeUserId === null
        ? await meetings.seatedUsers(tx, projectId, action.assigneeOrgId)
        : [action.assigneeUserId];
    const told: NotificationRecipient[] = [];
    // In turn: the delivery holds one connection.
    for (const userId of users) {
      if (userId === actor.id) continue;
      const seat = await seatOf(tx, { tenantId, userId, projectId });
      if (seat?.principal.orgId !== action.assigneeOrgId) continue;
      if (reportsFor(seat.principal, projectId, action)) {
        told.push({ userId, organisationId: action.assigneeOrgId });
      }
    }
    return told;
  };

  return [
    defineNotificationType({
      typeKey: 'site.meeting_action_flagged',
      eventName: meetingActionFlaggedV1.type,
      class: 'assignment',
      urgency: 'normal',
      params: {},
      messages: {
        en: { title: 'An action of a meeting is flagged as not done' },
        ar: { title: 'أُشير إلى إجراء من اجتماع بأنه لم يُنجز' },
      },
      reason: 'assignee',
      recipients: asked,
      content: (event) => ({
        record: {
          type: 'meeting_action',
          id: meetingActionFlaggedV1.payload.parse(event.payload).action_id,
        },
        params: {},
      }),
    }),
  ];
}
