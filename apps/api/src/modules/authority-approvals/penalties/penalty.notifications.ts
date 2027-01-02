/**
 * A penalty was recorded: the project's readers of visits and the penalised company are told. The
 * title names no company and no amount (AC-AA-28).
 */
import { authorityPenaltyRecordedV1 } from '@pm/contracts';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import { VISIT_RECORD_TYPE } from '../inspections/inspection.repository.js';
import { visitReaders } from '../inspections/visit-readers.js';

export function authorityPenaltyNotification(logger: Pick<EventLogger, 'warn'>) {
  return defineNotificationType({
    typeKey: 'platform.authority_penalty_recorded',
    class: 'outcome',
    urgency: 'normal',
    eventName: authorityPenaltyRecordedV1.type,
    params: {},
    messages: {
      en: { title: 'A penalty was recorded after an authority visit' },
      ar: { title: 'سُجلت مخالفة بعد زيارة جهة حكومية' },
    },
    reason: 'participant',
    recipients: visitReaders(logger, (payload) => {
      const penalty = authorityPenaltyRecordedV1.payload.parse(payload);
      return { inspectionId: penalty.inspection_id, alsoOrgIds: [penalty.issued_to_org_id] };
    }),
    content: (event) => ({
      record: {
        type: VISIT_RECORD_TYPE,
        id: authorityPenaltyRecordedV1.payload.parse(event.payload).inspection_id,
      },
      params: {},
    }),
  });
}
