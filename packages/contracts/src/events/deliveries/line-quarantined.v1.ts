import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** Goods of one delivery line failed inspection. Ids only: the reader reads the record. */
export const deliveryLineQuarantinedV1 = defineEventContract({
  type: 'delivery.line_quarantined.v1',
  aggregateType: 'delivery',
  payload: z.strictObject({
    delivery_id: z.uuid().meta({ sensitivity: 'S0' }),
    line_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that recorded the delivery, whose people are told. */
    owner_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
