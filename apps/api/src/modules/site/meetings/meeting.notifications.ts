import {
  meetingChangedV1,
  meetingSeriesEndedV1,
  meetingSeriesInvitedV1,
  type MEETING_CHANGES,
} from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import {
  defineNotificationType,
  type NotificationTypeSpec,
} from '../../platform/notifications/domain/notification-type.js';
import { meetingAudiences } from './meeting.recipients.js';

const invitation = (
  spec: Pick<NotificationTypeSpec, 'typeKey' | 'eventName' | 'recipients' | 'content'>,
  en: string,
  ar: string,
) =>
  defineNotificationType({
    ...spec,
    class: 'assignment',
    urgency: 'normal',
    params: {},
    messages: { en: { title: en }, ar: { title: ar } },
    reason: 'invitee',
  });

/** What the invited people of a meeting are told. Titles name no record: the record is shown. */
export function meetingNotifications(database: ScopedDatabase, logger: Pick<EventLogger, 'warn'>) {
  const audiences = meetingAudiences(database, logger);

  const changed = (
    change: (typeof MEETING_CHANGES)[number],
    typeKey: string,
    en: string,
    ar: string,
  ) =>
    invitation(
      {
        typeKey,
        eventName: meetingChangedV1.type,
        // One event, one change: the other types of this event tell nobody.
        recipients: (input) =>
          meetingChangedV1.payload.parse(input.event.payload).change === change
            ? audiences.meeting(input)
            : Promise.resolve([]),
        content: (event) => ({
          record: {
            type: 'meeting',
            id: meetingChangedV1.payload.parse(event.payload).meeting_id,
          },
          params: {},
        }),
      },
      en,
      ar,
    );

  return [
    invitation(
      {
        typeKey: 'site.meeting_invited',
        eventName: meetingSeriesInvitedV1.type,
        recipients: audiences.series,
        content: (event) => ({
          record: {
            type: 'meeting_series',
            id: meetingSeriesInvitedV1.payload.parse(event.payload).series_id,
          },
          params: {},
        }),
      },
      'You are invited to a meeting series',
      'دعوة إلى سلسلة اجتماعات',
    ),
    invitation(
      {
        typeKey: 'site.meeting_series_ended',
        eventName: meetingSeriesEndedV1.type,
        recipients: audiences.endedSeries,
        content: (event) => ({
          record: {
            type: 'meeting_series',
            id: meetingSeriesEndedV1.payload.parse(event.payload).series_id,
          },
          params: {},
        }),
      },
      'A meeting series has ended',
      'انتهت سلسلة اجتماعات',
    ),
    changed('rescheduled', 'site.meeting_moved', 'A meeting has a new time', 'تغيّر موعد اجتماع'),
    changed('cancelled', 'site.meeting_cancelled', 'A meeting was cancelled', 'أُلغي اجتماع'),
    changed(
      'agenda_issued',
      'site.meeting_agenda_issued',
      'A meeting agenda was issued',
      'صدر جدول أعمال اجتماع',
    ),
  ];
}
