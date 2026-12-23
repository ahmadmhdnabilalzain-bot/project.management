import { z } from 'zod';
import { defineEventContract } from '../contract.js';
import { blockerStatusFields } from './blocker-fields.js';

/**
 * A blocker was acknowledged, resolved, confirmed, reopened, escalated, re-dated, cancelled or
 * reassigned (design EV-B2). `change` names the last three, which the status does not tell.
 */
export const blockerStatusChangedV1 = defineEventContract({
  type: 'blocker.status_changed.v1',
  aggregateType: 'blocker',
  payload: z.strictObject({
    ...blockerStatusFields,
    change: z.enum(['redated', 'cancelled', 'reassigned']).meta({ sensitivity: 'S0' }).optional(),
  }),
});
