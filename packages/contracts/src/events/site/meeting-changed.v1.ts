import { z } from 'zod';
import { defineEventContract } from '../contract.js';

export const MEETING_CHANGES = ['rescheduled', 'cancelled', 'agenda_issued'] as const;

/**
 * One meeting changed on its own. Ids and the new time only: what a reader is shown is read from
 * the meeting, under their own grant.
 */
export const meetingChangedV1 = defineEventContract({
  type: 'meeting.changed.v1',
  aggregateType: 'meeting',
  payload: z.strictObject({
    meeting_id: z.uuid().meta({ sensitivity: 'S0' }),
    change: z.enum(MEETING_CHANGES).meta({ sensitivity: 'S0' }),
    /** The time after the change: a later move makes this event outdated. */
    scheduled_at: z.iso.datetime().meta({ sensitivity: 'S0' }),
    /** The company that made the change. It holds the record, so its scope can read it. */
    acting_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
