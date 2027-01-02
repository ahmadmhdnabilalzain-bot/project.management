import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** The checking company sent an action back to be done again. Ids only. */
export const meetingActionSentBackV1 = defineEventContract({
  type: 'meeting_action.sent_back.v1',
  aggregateType: 'meeting_action',
  payload: z.strictObject({
    action_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that sent it back. It holds the record, so its scope can read it. */
    acting_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
