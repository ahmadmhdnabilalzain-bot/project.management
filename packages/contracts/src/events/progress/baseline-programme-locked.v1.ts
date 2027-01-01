import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A baseline was locked: the plan the site is measured against changed. Ids only. */
export const baselineProgrammeLockedV1 = defineEventContract({
  type: 'baseline_programme.locked.v1',
  aggregateType: 'baseline_programme',
  payload: z.strictObject({
    baseline_id: z.uuid().meta({ sensitivity: 'S0' }),
    version_no: z.number().int().min(1).meta({ sensitivity: 'S0' }),
    kind: z.enum(['original', 'revised']).meta({ sensitivity: 'S0' }),
  }),
});
