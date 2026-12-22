import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * `contract_commercial.changed.v1` (CON): the value was recorded or changed. It says which contract
 * and which version, never an amount: a consumer reads the row under its own access.
 */
export const contractCommercialChangedV1 = defineEventContract({
  type: 'contract_commercial.changed.v1',
  aggregateType: 'contract_commercial',
  payload: z.strictObject({
    contract_id: z.uuid().meta({ sensitivity: 'S0' }),
    row_version: z.int().min(1).meta({ sensitivity: 'S0' }),
  }),
});
