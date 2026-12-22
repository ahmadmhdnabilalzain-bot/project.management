import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * FE-3 `form_version.published` (design forms-builder §8.2), a thin event: which version of
 * which definition was published. The document is read through the forms API, in tenant
 * context. `project_id` of the envelope is null for a tenant-wide version.
 */
export const formVersionPublishedV1 = defineEventContract({
  type: 'form_version.published.v1',
  aggregateType: 'form_version',
  payload: z.strictObject({
    version_id: z.uuid().meta({ sensitivity: 'S0' }),
    definition_id: z.uuid().meta({ sensitivity: 'S0' }),
    definition_key: z
      .string()
      .max(64)
      .regex(/^[a-z][a-z0-9_.]{0,63}$/)
      .meta({ sensitivity: 'S1' }),
    number: z.int().positive().meta({ sensitivity: 'S0' }),
    scope: z.enum(['tenant', 'project']).meta({ sensitivity: 'S0' }),
  }),
});
