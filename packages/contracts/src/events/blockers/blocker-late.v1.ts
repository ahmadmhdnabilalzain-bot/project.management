import { z } from 'zod';
import { defineEventContract } from '../contract.js';
import { blockerStatusFields } from './blocker-fields.js';

/**
 * A blocker was still open after the date it was needed by (design EV-B2, the `late` flag). The
 * blocker itself does not change, so this is an event of the notice, sent once for each blocker.
 */
export const blockerLateV1 = defineEventContract({
  type: 'blocker.late.v1',
  aggregateType: 'blocker_late_notice',
  payload: z.strictObject(blockerStatusFields),
});
