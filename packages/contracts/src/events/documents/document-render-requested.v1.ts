import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A document waits to be made for a record (docs/design/document-jobs.md). Ids only. */
export const documentRenderRequestedV1 = defineEventContract({
  type: 'document.render_requested.v1',
  aggregateType: 'document_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that asked for it: the job acts as it and no other. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
