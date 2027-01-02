import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * A check of the AI hints switched itself off on the installation's own verdicts. The
 * administrators are told; no company, person or word of a verdict is in it.
 */
export const aiHintCheckSuppressedV1 = defineEventContract({
  type: 'ai_hint_check.suppressed.v1',
  aggregateType: 'ai_hint_check',
  payload: z.strictObject({ check_id: z.string().max(16).meta({ sensitivity: 'S0' }) }),
});
