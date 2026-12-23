import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A scanned drawing file waits for its PDF (docs/design/cad-and-print.md). Ids only. */
export const documentDrawingConversionRequestedV1 = defineEventContract({
  type: 'document.drawing_conversion_requested.v1',
  aggregateType: 'conversion_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    attachment_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that added the file: the job acts as it and no other. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
