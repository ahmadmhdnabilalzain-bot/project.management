import { z } from 'zod';
import { CONTRACT_ROLES } from '../../contract/values.js';
import { defineEventContract } from '../contract.js';

/** `contract.party_changed.v1` (WSH): a role was given or taken after creation. */
export const contractPartyChangedV1 = defineEventContract({
  type: 'contract.party_changed.v1',
  aggregateType: 'contract',
  payload: z.strictObject({
    contract_id: z.uuid().meta({ sensitivity: 'S0' }),
    participant_id: z.uuid().meta({ sensitivity: 'S1' }),
    role: z.enum(CONTRACT_ROLES).meta({ sensitivity: 'S0' }),
    change: z.enum(['added', 'removed']).meta({ sensitivity: 'S0' }),
  }),
});
