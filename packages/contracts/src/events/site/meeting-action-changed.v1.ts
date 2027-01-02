import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** The issued minutes changed an action that was already live. Ids only. */
export const meetingActionChangedV1 = defineEventContract({
  type: 'meeting_action.changed.v1',
  aggregateType: 'meeting_action',
  payload: z.strictObject({
    action_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that issued the minutes. It holds the record, so its scope can read it. */
    acting_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
