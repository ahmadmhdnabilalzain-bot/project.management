import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A clean file waits for its text to be read, for search (ADR-0016 section 4). Ids only. */
export const documentTextRequestedV1 = defineEventContract({
  type: 'document.text_requested.v1',
  aggregateType: 'document_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    attachment_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company whose file it is: the job acts as it and no other. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
