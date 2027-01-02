import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** An action that was live is cancelled by the issued minutes. Ids only. */
export const meetingActionCancelledV1 = defineEventContract({
  type: 'meeting_action.cancelled.v1',
  aggregateType: 'meeting_action',
  payload: z.strictObject({
    action_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that issued the minutes. It holds the record, so its scope can read it. */
    acting_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
