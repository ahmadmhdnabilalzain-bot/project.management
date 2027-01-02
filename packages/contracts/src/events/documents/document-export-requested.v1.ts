import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** An export waits to be made for the person who asked (ADR-0017 D6). Ids only. */
export const documentExportRequestedV1 = defineEventContract({
  type: 'document.export_requested.v1',
  aggregateType: 'document_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company of the person who asked: the job acts as it and no other. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
