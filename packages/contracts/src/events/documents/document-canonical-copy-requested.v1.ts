import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A scanned file waits for its canonical copy (docs/design/document-jobs.md). Ids only. */
export const documentCanonicalCopyRequestedV1 = defineEventContract({
  type: 'document.canonical_copy_requested.v1',
  aggregateType: 'document_job',
  payload: z.strictObject({
    job_id: z.uuid().meta({ sensitivity: 'S0' }),
    attachment_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that added the file: the job acts as it and no other. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
