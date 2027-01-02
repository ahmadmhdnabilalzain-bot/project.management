import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * An administrator asked for a person's lost second factor to be reset. The worker does it at the
 * identity provider. Ids only: who it is about is read from the row.
 */
export const secondFactorResetRequestedV1 = defineEventContract({
  type: 'second_factor_reset.requested.v1',
  aggregateType: 'second_factor_reset',
  payload: z.strictObject({
    reset_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
