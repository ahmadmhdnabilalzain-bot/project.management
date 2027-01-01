import { z } from 'zod';
import { EOT_STATUSES } from '../../variations/eot-values.js';
import { defineEventContract } from '../contract.js';

/** `eot_claim.changed.v1` (WSH): an extension of time claim moved. No amount, no text. */
export const eotClaimChangedV1 = defineEventContract({
  type: 'eot_claim.changed.v1',
  aggregateType: 'eot_claim',
  payload: z.strictObject({
    eot_claim_id: z.uuid().meta({ sensitivity: 'S0' }),
    status: z.enum(EOT_STATUSES).meta({ sensitivity: 'S0' }),
  }),
});
