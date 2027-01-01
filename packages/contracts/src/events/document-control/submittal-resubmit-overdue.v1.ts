import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * `submittal.resubmit_overdue.v1` (GRT): the date to send a submittal again has passed. Published
 * once for each week it stays so; week 0 is the first day late.
 */
export const submittalResubmitOverdueV1 = defineEventContract({
  type: 'submittal.resubmit_overdue.v1',
  aggregateType: 'submittal_date_notice',
  payload: z.strictObject({
    submittal_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that has to send it again: the record is read in its scope. */
    owner_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    due_on: z.iso.date().meta({ sensitivity: 'S0' }),
    week: z.number().int().min(0).meta({ sensitivity: 'S0' }),
  }),
});
