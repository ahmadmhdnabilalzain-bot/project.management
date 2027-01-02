import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * `authority_inspection.taken_over.v1` (WSH): another main contractor took over a chain of visits
 * whose host left the project. What the host alone was granted is granted to the new one.
 */
export const authorityInspectionTakenOverV1 = defineEventContract({
  type: 'authority_inspection.taken_over.v1',
  aggregateType: 'authority_inspection',
  payload: z.strictObject({
    from_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    host_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
