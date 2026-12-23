import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** `payment_claim.reminder_due.v1` (GRT): a claim is nearly due, or past due. Ids and the kind. */
export const paymentClaimReminderDueV1 = defineEventContract({
  type: 'payment_claim.reminder_due.v1',
  // The notice, not the claim: two notices of one claim can fall on the same version of it.
  aggregateType: 'payment_claim_notice',
  payload: z.strictObject({
    claim_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that raised it: the claim is read in its scope. */
    contractor_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    reminder: z.enum(['due_soon', 'late']).meta({ sensitivity: 'S0' }),
  }),
});
