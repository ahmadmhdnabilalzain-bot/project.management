import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A generated file is filed with its record. Ids only. */
export const documentGeneratedV1 = defineEventContract({
  type: 'document.generated.v1',
  aggregateType: 'document_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    attachment_id: z.uuid().meta({ sensitivity: 'S0' }),
    record_type: z
      .string()
      .max(63)
      .regex(/^[a-z][a-z0-9_]{1,62}$/)
      .meta({ sensitivity: 'S0' }),
    record_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
