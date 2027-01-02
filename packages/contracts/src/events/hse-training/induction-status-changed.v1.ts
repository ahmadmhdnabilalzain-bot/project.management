import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * E-35 (design `docs/design/04-hse-core.md` section 6.1): a worker's induction result was
 * recorded. Ids and a date only. `holder_org_id` holds the worker and is the only organisation a
 * consumer may act for.
 */
export const inductionStatusChangedV1 = defineEventContract({
  type: 'induction.status_changed.v1',
  aggregateType: 'induction_result',
  payload: z.strictObject({
    worker_id: z.uuid().meta({ sensitivity: 'S1' }),
    holder_org_id: z.uuid().meta({ sensitivity: 'S1' }),
    employer_org_id: z.uuid().meta({ sensitivity: 'S1' }),
    status: z.enum(['passed', 'failed', 'attended']).meta({ sensitivity: 'S1' }),
    valid_to: z.iso.date().nullable().meta({ sensitivity: 'S1' }),
  }),
});
