import { z } from 'zod';
import { CONTRACT_KINDS } from '../../contract/values.js';
import { defineEventContract } from '../contract.js';

/** `contract.created.v1` (WSH): a contract is on the register. No amount, no text. */
export const contractCreatedV1 = defineEventContract({
  type: 'contract.created.v1',
  aggregateType: 'contract',
  payload: z.strictObject({
    contract_id: z.uuid().meta({ sensitivity: 'S0' }),
    kind: z.enum(CONTRACT_KINDS).meta({ sensitivity: 'S0' }),
  }),
});
