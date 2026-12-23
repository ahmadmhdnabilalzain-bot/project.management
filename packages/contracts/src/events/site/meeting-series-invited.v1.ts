import { z } from 'zod';
import { defineEventContract } from '../contract.js';
import { meetingSeriesFields } from './meeting-fields.js';

/** A series was created with its first meeting: its invitees are told of the series once. */
export const meetingSeriesInvitedV1 = defineEventContract({
  type: 'meeting_series.invited.v1',
  aggregateType: 'meeting_series',
  payload: z.strictObject(meetingSeriesFields),
});
