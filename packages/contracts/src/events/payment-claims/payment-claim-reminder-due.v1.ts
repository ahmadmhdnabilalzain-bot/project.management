import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** `payment_claim.reminder_due.v1` (GRT): a claim is nearly due, or past due. Ids and the kind. */
export const paymentClaimReminderDueV1 = defineEventContract({
  type: 'payment_claim.reminder_due.v1',
  aggregateType: 'payment_claim',
  payload: z.strictObject({
    claim_id: z.uuid().meta({ sensitivity: 'S0' }),
    reminder: z.enum(['due_soon', 'late']).meta({ sensitivity: 'S0' }),
  }),
});
