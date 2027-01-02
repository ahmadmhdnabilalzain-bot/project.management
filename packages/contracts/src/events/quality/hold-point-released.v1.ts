import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** E-28: a consultant released a hold point with a signature. Identifiers only, never money. */
export const holdPointReleasedV1 = defineEventContract({
  type: 'hold_point.released.v1',
  aggregateType: 'wir',
  payload: z.strictObject({
    inspection_request_id: z.uuid().meta({ sensitivity: 'S0' }),
    itp_id: z.uuid().meta({ sensitivity: 'S0' }),
    itp_point_id: z.uuid().meta({ sensitivity: 'S0' }),
    wbs_node_id: z.uuid().meta({ sensitivity: 'S0' }),
    location_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
