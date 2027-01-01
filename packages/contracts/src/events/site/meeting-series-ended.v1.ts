import { z } from 'zod';
import { defineEventContract } from '../contract.js';
import { meetingSeriesFields } from './meeting-fields.js';

/** A series ended. The meetings it cancelled with it are not told one by one. */
export const meetingSeriesEndedV1 = defineEventContract({
  type: 'meeting_series.ended.v1',
  aggregateType: 'meeting_series',
  payload: z.strictObject(meetingSeriesFields),
});
