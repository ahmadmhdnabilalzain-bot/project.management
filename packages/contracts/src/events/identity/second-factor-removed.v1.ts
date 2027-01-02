import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * A reset took a person's second factor away at the identity provider. The person is told. Ids
 * only: who it is about is read from the row.
 */
export const secondFactorRemovedV1 = defineEventContract({
  type: 'second_factor_reset.removed.v1',
  aggregateType: 'second_factor_reset',
  payload: z.strictObject({
    reset_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
