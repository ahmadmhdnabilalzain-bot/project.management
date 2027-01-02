import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A scanned IFC file waits for its parts (docs/design/model-viewer.md). Ids only. */
export const documentModelConversionRequestedV1 = defineEventContract({
  type: 'document.model_conversion_requested.v1',
  aggregateType: 'model_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    attachment_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that added the file: the job acts as it and no other. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
