import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** `security.expiry_due.v1` (CON): a bond or a policy is near its expiry. Ids and the warning. */
export const securityExpiryDueV1 = defineEventContract({
  type: 'security.expiry_due.v1',
  // The warning, not the record: each warning of one record is its own notice.
  aggregateType: 'expiry_notice',
  payload: z.strictObject({
    security_type: z.enum(['bond', 'insurance_policy']).meta({ sensitivity: 'S0' }),
    security_id: z.uuid().meta({ sensitivity: 'S0' }),
    contract_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
