import { z } from 'zod';
import { defineEventContract } from '../contract.js';
import { blockerRaisedFields } from './blocker-fields.js';

/** A blocker was raised (register design EV-B1). */
export const blockerRaisedV1 = defineEventContract({
  type: 'blocker.raised.v1',
  aggregateType: 'blocker',
  payload: z.strictObject(blockerRaisedFields),
});
