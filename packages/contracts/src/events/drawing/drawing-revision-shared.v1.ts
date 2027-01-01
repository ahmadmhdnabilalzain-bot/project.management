import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A drawing revision left work in progress, so its file is fixed. Ids only. */
export const drawingRevisionSharedV1 = defineEventContract({
  type: 'drawing.revision_shared.v1',
  aggregateType: 'drawing_revision',
  payload: z.strictObject({
    drawing_id: z.uuid().meta({ sensitivity: 'S0' }),
    revision_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The originating company: what reads the file acts as it. */
    org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
