import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * The host's administrator took another company's person off a project. Ids only: that
 * company's administrators are told.
 */
export const projectSeatRemovedByHostV1 = defineEventContract({
  type: 'project_member.removed_by_host.v1',
  aggregateType: 'project_member',
  payload: z.strictObject({
    organisation_id: z.uuid().meta({ sensitivity: 'S0' }),
    user_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
