import { authorityRequirementRemovedFromGateV1 } from '@pm/contracts';
import type { EventLogger } from '../../../platform/events/observability/ports.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import { seatReader } from '../../platform/notifications/seat-reader.js';
import { developerApprovers } from './developer-approvers.js';

/** The developer's approvers hear of a required item that no longer stands on its gate. */
export const authorityRemovedFromGateNotification = (logger: Pick<EventLogger, 'warn'>) => {
  const seatOf = seatReader(logger);
  return defineNotificationType({
    typeKey: 'platform.authority_removed_from_gate',
    class: 'outcome',
    urgency: 'normal',
    eventName: authorityRequirementRemovedFromGateV1.type,
    params: {},
    messages: {
      en: { title: 'A required authority item was taken off a stage gate' },
      ar: { title: 'أُزيل بند حكومي إلزامي من بوابة مرحلة' },
    },
    reason: 'approver',
    recipients: async ({ tx, event }) => {
      const { tenantId, projectId, actor } = event.envelope;
      if (projectId === null) throw new Error('An authority event names no project.');
      const people = await developerApprovers(tx, seatOf, { tenantId, projectId });
      return people.filter((one) => one.userId !== actor.id);
    },
    content: (event) => ({
      record: {
        type: 'authority_requirement',
        id: authorityRequirementRemovedFromGateV1.payload.parse(event.payload).requirement_id,
      },
      params: {},
    }),
  });
};
