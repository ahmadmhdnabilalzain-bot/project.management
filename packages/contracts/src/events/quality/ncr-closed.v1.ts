import { z } from 'zod';
import { NCR_COST_STATES } from '../../quality/ncrs.js';
import { defineEventContract } from '../contract.js';

/** E-31: a non-conformance report was closed. The cost state, never an amount (R7). */
export const ncrClosedV1 = defineEventContract({
  type: 'ncr.closed.v1',
  aggregateType: 'ncr',
  payload: z.strictObject({
    ncr_id: z.uuid().meta({ sensitivity: 'S0' }),
    responsible_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    cost_state: z.enum(NCR_COST_STATES).meta({ sensitivity: 'S1' }),
  }),
});
