import { z } from 'zod';
import { defineRoute } from '../routes.js';
import { MEETING_STATUSES } from './meeting-values.js';
import { paging } from './meetings.js';

/** A window of at most a year, so one answer stays bounded. */
export const myMeetingsQuerySchema = z
  .strictObject({ from: z.iso.date(), to: z.iso.date(), ...paging })
  .refine(({ from, to }) => to >= from && Date.parse(to) - Date.parse(from) <= 366 * 86_400_000, {
    error: '`to` must be on or after `from` and at most 366 days later',
    path: ['to'],
  });
export type MyMeetingsQuery = z.infer<typeof myMeetingsQuerySchema>;

/** Only what an invitation says: never the agenda, the minutes or who else was invited. */
export const myMeetingSchema = z.strictObject({
  meetingId: z.uuid(),
  projectId: z.uuid(),
  projectName: z.string(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  scheduledAt: z.iso.datetime(),
  durationMin: z.int(),
  venueText: z.string().nullable(),
  status: z.enum(MEETING_STATUSES),
});
export type MyMeeting = z.infer<typeof myMeetingSchema>;
export const myMeetingsSchema = z.object({
  items: z.array(myMeetingSchema),
  nextCursor: z.string().nullable(),
});
export type MyMeetingsResponse = z.infer<typeof myMeetingsSchema>;

export const myMeetingsRoute = defineRoute({
  operationId: 'listMyMeetings',
  method: 'get',
  path: '/v1/me/meetings',
  summary: 'Meetings that name the caller as an attendee, across the projects of their company',
  tags: ['site'],
  responses: { 200: { description: 'Oldest first.', schema: myMeetingsSchema } },
});
