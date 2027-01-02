import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A revision of the requirements of a system was issued. Ids only. */
export const requirementIssuedV1 = defineEventContract({
  type: 'requirement.issued.v1',
  aggregateType: 'requirement_system',
  payload: z.strictObject({
    system_id: z.uuid().meta({ sensitivity: 'S0' }),
    revision_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
