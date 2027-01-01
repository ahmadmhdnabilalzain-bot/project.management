import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * `authority_inspection.visit_notice_due.v1` (WSH): a visit was booked, its period opened or its
 * period is about to end (L-061). Ids and the kind.
 */
export const authorityVisitNoticeDueV1 = defineEventContract({
  type: 'authority_inspection.visit_notice_due.v1',
  // The notice, not the visit: a job writes it without changing the visit.
  aggregateType: 'authority_visit_notice',
  payload: z.strictObject({
    inspection_id: z.uuid().meta({ sensitivity: 'S0' }),
    notice: z.enum(['booked', 'window_open', 'window_ending']).meta({ sensitivity: 'S0' }),
  }),
});
