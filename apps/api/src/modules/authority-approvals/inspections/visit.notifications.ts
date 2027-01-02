/**
 * Who hears of a visit's booking and of its period (L-061): the client side, the consultant and the
 * main contractor that hosts the visit. A title names no record and no company.
 */
import { authorityVisitNoticeDueV1 } from '@pm/contracts';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { VISIT_RECORD_TYPE } from './inspection.repository.js';
import { visitReaders } from './visit-readers.js';

const TITLES = {
  booked: {
    en: 'An authority visit was booked',
    ar: 'حُجزت زيارة لجهة حكومية',
  },
  window_open: {
    en: 'The period of an authority visit has opened',
    ar: 'بدأت فترة زيارة الجهة الحكومية',
  },
  window_ending: {
    en: 'The period of an authority visit is about to end',
    ar: 'فترة زيارة الجهة الحكومية على وشك الانتهاء',
  },
} as const;

export function authorityVisitNotifications(logger: Pick<EventLogger, 'warn'>) {
  const recipients = visitReaders(logger, (payload) => ({
    inspectionId: authorityVisitNoticeDueV1.payload.parse(payload).inspection_id,
  }));
  return (['booked', 'window_open', 'window_ending'] as const).map((notice) =>
    defineNotificationType({
      typeKey: `platform.authority_visit_${notice}`,
      class: 'outcome',
      urgency: 'normal',
      eventName: authorityVisitNoticeDueV1.type,
      params: {},
      messages: {
        en: { title: TITLES[notice].en },
        ar: { title: TITLES[notice].ar },
      },
      reason: 'participant',
      // One event carries the three notices: a type answers only for its own.
      recipients: (input) =>
        authorityVisitNoticeDueV1.payload.parse(input.event.payload).notice === notice
          ? recipients(input)
          : Promise.resolve([]),
      content: (event) => ({
        record: {
          type: VISIT_RECORD_TYPE,
          id: authorityVisitNoticeDueV1.payload.parse(event.payload).inspection_id,
        },
        params: {},
      }),
    }),
  );
}
