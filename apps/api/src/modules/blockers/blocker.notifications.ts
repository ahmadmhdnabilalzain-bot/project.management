import { blockerRaisedV1, blockerStatusChangedV1 } from '@pm/contracts';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { blockingPeople, type ChangeAudience, changePeople } from './blocker.recipients.js';

/** "Another company waits for yours": told to the blocking side when a blocker is raised. */
export const blockerRaisedNotification = (logger: Pick<EventLogger, 'warn'>) =>
  defineNotificationType({
    typeKey: 'platform.blocker_raised',
    class: 'assignment',
    urgency: 'normal',
    eventName: blockerRaisedV1.type,
    params: {},
    messages: {
      en: { title: 'A blocker is waiting for your company' },
      ar: { title: 'عائق بانتظار شركتكم' },
    },
    reason: 'blocking_party',
    recipients: blockingPeople(logger),
    content: (event) => ({
      record: { type: 'blocker', id: blockerRaisedV1.payload.parse(event.payload).blocker_id },
      params: {},
    }),
  });

const changed = (
  logger: Pick<EventLogger, 'warn'>,
  typeKey: string,
  audience: ChangeAudience,
  titles: { readonly en: string; readonly ar: string },
) =>
  defineNotificationType({
    typeKey,
    class:
      audience.side === 'blocking' && audience.change === 'reassigned' ? 'assignment' : 'outcome',
    urgency: 'normal',
    eventName: blockerStatusChangedV1.type,
    params: {},
    messages: { en: { title: titles.en }, ar: { title: titles.ar } },
    reason: audience.side === 'blocking' ? 'blocking_party' : 'blocked_party',
    recipients: changePeople(logger, audience),
    content: (event) => ({
      record: {
        type: 'blocker',
        id: blockerStatusChangedV1.payload.parse(event.payload).blocker_id,
      },
      params: {},
    }),
  });

/** A new clear date, a hand-over to another company and a withdrawal. */
export const blockerChangeNotifications = (logger: Pick<EventLogger, 'warn'>) => [
  changed(
    logger,
    'platform.blocker_redated',
    { change: 'redated', side: 'blocked' },
    { en: 'A blocker has a new clear date', ar: 'تغيّر موعد إزالة أحد العوائق' },
  ),
  changed(
    logger,
    'platform.blocker_assigned',
    { change: 'reassigned', side: 'blocking' },
    { en: 'A blocker was handed to your company', ar: 'أُسند عائق إلى شركتكم' },
  ),
  changed(
    logger,
    'platform.blocker_reassigned',
    { change: 'reassigned', side: 'blocked' },
    { en: 'A blocker moved to another company', ar: 'انتقل عائق إلى شركة أخرى' },
  ),
  changed(
    logger,
    'platform.blocker_cancelled',
    { change: 'cancelled', side: 'blocking' },
    { en: 'A blocker was withdrawn', ar: 'سُحب أحد العوائق' },
  ),
];
