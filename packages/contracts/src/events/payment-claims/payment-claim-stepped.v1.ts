import { z } from 'zod';
import { PAYMENT_CLAIM_STAGES, PAYMENT_CLAIM_STEP_KINDS } from '../../payment-claims/values.js';
import { defineEventContract } from '../contract.js';

/** `payment_claim.stepped.v1` (GRT): a claim moved. No amount, no text. */
export const paymentClaimSteppedV1 = defineEventContract({
  type: 'payment_claim.stepped.v1',
  aggregateType: 'payment_claim',
  payload: z.strictObject({
    claim_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that raised it: the claim is read in its scope. */
    contractor_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    kind: z.enum(PAYMENT_CLAIM_STEP_KINDS).meta({ sensitivity: 'S0' }),
    stage: z.enum(PAYMENT_CLAIM_STAGES).meta({ sensitivity: 'S0' }),
  }),
});
