import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A weight set came into force. Ids and version only: readers fetch the set in tenant context. */
export const progressWeightSetActivatedV1 = defineEventContract({
  type: 'progress.weight_set_activated.v1',
  aggregateType: 'progress_weight_set',
  payload: z.strictObject({
    weight_set_id: z.uuid().meta({ sensitivity: 'S0' }),
    version_no: z.number().int().min(1).meta({ sensitivity: 'S0' }),
  }),
});
