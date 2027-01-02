import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * A company has papers that are due and nobody to warn (M11-5a). Its administrators are asked to
 * appoint someone. It names the company only.
 */
export const compliancePapersUnkeptV1 = defineEventContract({
  type: 'compliance.papers_unkept.v1',
  aggregateType: 'expiry_notice',
  payload: z.strictObject({
    owner_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
