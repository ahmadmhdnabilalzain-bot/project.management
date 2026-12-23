import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * Somebody who may read a document asks for it to be made again, because it failed or is late
 * (docs/design/document-jobs.md). Ids only.
 */
export const documentRenderAgainRequestedV1 = defineEventContract({
  type: 'document.render_again_requested.v1',
  aggregateType: 'document_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company the job acts as. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
