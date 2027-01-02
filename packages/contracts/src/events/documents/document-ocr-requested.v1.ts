import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** Scanned pages of a clean file wait to be read, for search. Ids only. */
export const documentOcrRequestedV1 = defineEventContract({
  type: 'document.ocr_requested.v1',
  aggregateType: 'document_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    attachment_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company whose file it is: the job acts as it and no other. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
