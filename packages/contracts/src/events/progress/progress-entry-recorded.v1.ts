import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A claim was recorded on a leaf. Ids only: the value is read through the module, in tenant context. */
export const progressEntryRecordedV1 = defineEventContract({
  type: 'progress.entry_recorded.v1',
  aggregateType: 'progress_leaf',
  payload: z.strictObject({
    wbs_node_id: z.uuid().meta({ sensitivity: 'S0' }),
    entry_id: z.uuid().meta({ sensitivity: 'S0' }),
    as_of: z.iso.date().max(10).meta({ sensitivity: 'S0' }),
  }),
});
