/**
 * Who is told of a delivery. One notice: the person who recorded it hears that goods failed
 * inspection, because only their company returns or scraps them (design §3.1). The planner drops
 * a person who may no longer see the delivery, through `delivery.describe.ts`.
 */
import { deliveryLineQuarantinedV1 } from '@pm/contracts';
import { defineNotificationType } from '../platform/notifications/domain/notification-type.js';
import { DeliveryRepository } from './delivery.repository.js';

export function goodsQuarantinedNotification() {
  const repository = new DeliveryRepository();

  return defineNotificationType({
    typeKey: 'platform.goods_quarantined',
    class: 'outcome',
    urgency: 'normal',
    eventName: deliveryLineQuarantinedV1.type,
    params: {},
    messages: {
      en: { title: 'Goods failed inspection' },
      ar: { title: 'لم تجتز المواد الفحص' },
    },
    reason: 'recorder',
    recipients: async ({ tx, event }) => {
      const { projectId, actor } = event.envelope;
      if (projectId === null) throw new Error('A delivery event names no project.');
      const raised = deliveryLineQuarantinedV1.payload.parse(event.payload);
      const row = await repository.find(tx, projectId, raised.delivery_id, null);
      const recorder = row?.createdBy;
      if (row === null || !recorder || recorder === actor.id) return [];
      return [{ userId: recorder, organisationId: row.ownerOrgId }];
    },
    content: (event) => ({
      record: {
        type: 'delivery',
        id: deliveryLineQuarantinedV1.payload.parse(event.payload).delivery_id,
      },
      params: {},
    }),
  });
}
