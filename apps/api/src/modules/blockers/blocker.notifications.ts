import { blockerRaisedV1 } from '@pm/contracts';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import { blockingPeople } from './blocker.recipients.js';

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
