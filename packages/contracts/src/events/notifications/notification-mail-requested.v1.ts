import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** One notification is to be mailed as well (ADR-0015 D7). The id only: no address, no text. */
export const notificationMailRequestedV1 = defineEventContract({
  type: 'notification_mail.requested.v1',
  aggregateType: 'notification_delivery',
  payload: z.strictObject({
    delivery_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
