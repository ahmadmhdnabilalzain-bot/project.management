import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A company's own paper waits to be compared with its files (L-057). Ids only. */
export const privateDocumentCheckRequestedV1 = defineEventContract({
  type: 'document.private_check_requested.v1',
  aggregateType: 'document_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that holds the paper: the job acts as it and no other. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
