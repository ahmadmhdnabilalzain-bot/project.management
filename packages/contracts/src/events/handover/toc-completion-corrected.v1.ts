import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * The consultant changed the date of completion after recommending the taking over. Whoever
 * certifies is told: the date they are asked to certify is not the one recommended.
 */
export const tocCompletionCorrectedV1 = defineEventContract({
  type: 'toc.completion_corrected.v1',
  aggregateType: 'toc',
  payload: z.strictObject({
    toc_id: z.uuid().meta({ sensitivity: 'S0' }),
    issuer_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    issuer_kind: z.enum(['engineer', 'employer']).meta({ sensitivity: 'S0' }),
  }),
});
