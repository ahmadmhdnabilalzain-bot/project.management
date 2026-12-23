import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** The checking company flagged an action as not done. Ids only. */
export const meetingActionFlaggedV1 = defineEventContract({
  type: 'meeting_action.flagged.v1',
  aggregateType: 'meeting_action',
  payload: z.strictObject({
    action_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that flagged it. It holds the record, so its scope can read it. */
    acting_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
