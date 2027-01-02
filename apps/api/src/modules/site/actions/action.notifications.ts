/**
 * The notices of an action (design 03 section 3.10), for the company that acts. A flag goes to the
 * person named on it, else to those of the company who may report it. Sending back goes to the
 * person named, else to those who answer for the company's actions. A named person who has left the
 * project is replaced by these. The planner asks again what each may see.
 */
import {
  meetingActionCancelledV1,
  meetingActionChangedV1,
  meetingActionFlaggedV1,
  meetingActionSentBackV1,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import {
  defineNotificationType,
  type NotificationTypeSpec,
} from '../../platform/notifications/domain/notification-type.js';
import type { NotificationRecipient } from '../../platform/notifications/ports.js';
import type { ActionRow } from '../minutes/minutes.repository.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { MeetingRepository } from '../meetings/meeting.repository.js';
import { mayAssignActions, reportsFor } from './actions.access.js';
import { ActionsRepository } from './actions.repository.js';

const actions = new ActionsRepository();
const meetings = new MeetingRepository();

export function meetingActionNotifications(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
) {
  const seatOf = seatReader(logger);

  interface Notice {
    /** A later step makes the notice untrue: it then tells nobody. */
    readonly stillTrue: (action: ActionRow) => boolean;
    /** Who is told when nobody is named, or the named person has left. */
    readonly otherwise: (principal: Principal, projectId: string, action: ActionRow) => boolean;
  }

  const recipientsOf =
    ({ stillTrue, otherwise }: Notice): NotificationTypeSpec['recipients'] =>
    async ({ tx, event }) => {
      const { tenantId, projectId, actor } = event.envelope;
      if (projectId === null) throw new Error('An action event names no project.');
      // Both events carry the same two ids.
      const payload = meetingActionFlaggedV1.payload.parse(event.payload);
      const scope = { tenantId, projectId, partyOrgId: payload.acting_org_id };
      const action = await database.withScope(scope, (scoped) =>
        actions.find(scoped, projectId, payload.action_id),
      );
      if (action === undefined || !stillTrue(action)) return [];
      const orgId = action.assigneeOrgId;

      const among = async (
        users: readonly string[],
        may: (principal: Principal) => boolean,
      ): Promise<NotificationRecipient[]> => {
        const told: NotificationRecipient[] = [];
        // In turn: the delivery holds one connection.
        for (const userId of users) {
          const seat = await seatOf(tx, { tenantId, userId, projectId });
          if (seat?.principal.orgId === orgId && may(seat.principal)) {
            told.push({ userId, organisationId: orgId });
          }
        }
        return told;
      };

      const named =
        action.assigneeUserId === null
          ? []
          : await among([action.assigneeUserId], (p) => reportsFor(p, projectId, action));
      const found =
        named.length > 0
          ? named
          : await among(await meetings.seatedUsers(tx, projectId, orgId), (p) =>
              otherwise(p, projectId, action),
            );
      return found.filter((recipient) => recipient.userId !== actor.id);
    };

  const noticeType = (
    typeKey: string,
    contract: typeof meetingActionFlaggedV1,
    messages: { readonly en: string; readonly ar: string },
    notice: Notice,
  ) =>
    defineNotificationType({
      typeKey,
      eventName: contract.type,
      class: 'assignment',
      urgency: 'normal',
      params: {},
      messages: { en: { title: messages.en }, ar: { title: messages.ar } },
      reason: 'assignee',
      recipients: recipientsOf(notice),
      content: (event) => ({
        record: { type: 'meeting_action', id: contract.payload.parse(event.payload).action_id },
        params: {},
      }),
    });

  return [
    noticeType(
      'site.meeting_action_flagged',
      meetingActionFlaggedV1,
      {
        en: 'An action of a meeting is flagged as not done',
        ar: 'أُشير إلى إجراء من اجتماع بأنه لم يُنجز',
      },
      {
        stillTrue: (action) => action.flaggedAt !== null,
        // Nobody named: everyone who may report. The named person gone: who answers for it.
        otherwise: (principal, projectId, action) =>
          reportsFor(principal, projectId, action) &&
          (action.assigneeUserId === null || mayAssignActions(principal, projectId)),
      },
    ),
    noticeType(
      'site.meeting_action_sent_back',
      meetingActionSentBackV1,
      {
        en: 'An action of a meeting was sent back to you',
        ar: 'أُعيد إليكم إجراء من اجتماع',
      },
      {
        stillTrue: (action) => action.status === 'sent_back',
        otherwise: (principal, projectId) => mayAssignActions(principal, projectId),
      },
    ),
    noticeType(
      'site.meeting_action_changed',
      meetingActionChangedV1,
      {
        en: 'The minutes changed an action assigned to you',
        ar: 'غيّر المحضر إجراءً مسندًا إليكم',
      },
      {
        stillTrue: (action) => action.status !== 'cancelled',
        otherwise: (principal, projectId) => mayAssignActions(principal, projectId),
      },
    ),
    noticeType(
      'site.meeting_action_cancelled',
      meetingActionCancelledV1,
      {
        en: 'The minutes cancelled an action assigned to you',
        ar: 'ألغى المحضر إجراءً مسندًا إليكم',
      },
      {
        stillTrue: (action) => action.status === 'cancelled',
        otherwise: (principal, projectId) => mayAssignActions(principal, projectId),
      },
    ),
  ];
}
