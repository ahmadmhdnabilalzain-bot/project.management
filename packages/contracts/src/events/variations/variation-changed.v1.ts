import { z } from 'zod';
import { VARIATION_STATUSES } from '../../variations/values.js';
import { defineEventContract } from '../contract.js';

/** `variation.changed.v1` (WSH): a variation of the register moved. No amount, no text. */
export const variationChangedV1 = defineEventContract({
  type: 'variation.changed.v1',
  aggregateType: 'variation',
  payload: z.strictObject({
    variation_id: z.uuid().meta({ sensitivity: 'S0' }),
    status: z.enum(VARIATION_STATUSES).meta({ sensitivity: 'S0' }),
  }),
});
