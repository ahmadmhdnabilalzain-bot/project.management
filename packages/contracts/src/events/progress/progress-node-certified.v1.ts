import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * E-20: a consultant accepted or adjusted a claim, so the leaf has a new certified value.
 * Progress facts only; no amount of money exists in this module.
 */
export const progressNodeCertifiedV1 = defineEventContract({
  type: 'progress.node_certified.v1',
  aggregateType: 'progress_leaf',
  payload: z.strictObject({
    wbs_node_id: z.uuid().meta({ sensitivity: 'S0' }),
    location_id: z.uuid().nullable().meta({ sensitivity: 'S0' }),
    certified_ppm: z.number().int().min(0).max(1_000_000).meta({ sensitivity: 'S1' }),
    quantity_done_milli: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .nullable()
      .meta({ sensitivity: 'S1' }),
    unit: z
      .string()
      .max(16)
      .regex(/^[A-Za-z0-9/%.]+$/)
      .nullable()
      .meta({ sensitivity: 'S0' }),
    as_of: z.iso.date().max(10).meta({ sensitivity: 'S0' }),
    certifier: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
