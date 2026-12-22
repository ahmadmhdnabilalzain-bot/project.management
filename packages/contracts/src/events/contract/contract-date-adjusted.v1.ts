import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** `contract_date.adjusted.v1` (WSH): the completion date of a contract was recorded or changed. */
export const contractDateAdjustedV1 = defineEventContract({
  type: 'contract_date.adjusted.v1',
  aggregateType: 'contract',
  payload: z.strictObject({
    contract_id: z.uuid().meta({ sensitivity: 'S0' }),
    seq: z.int().min(1).meta({ sensitivity: 'S0' }),
    days_delta: z.int().meta({ sensitivity: 'S0' }),
    date_after: z.iso.date().meta({ sensitivity: 'S1' }),
    eot_claim_id: z.uuid().nullable().meta({ sensitivity: 'S0' }),
  }),
});
