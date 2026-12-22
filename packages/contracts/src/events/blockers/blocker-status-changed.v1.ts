import { z } from 'zod';
import { defineEventContract } from '../contract.js';
import { blockerStatusFields } from './blocker-fields.js';

/** A blocker was acknowledged, resolved, confirmed, reopened or escalated (design EV-B2). */
export const blockerStatusChangedV1 = defineEventContract({
  type: 'blocker.status_changed.v1',
  aggregateType: 'blocker',
  payload: z.strictObject(blockerStatusFields),
});
