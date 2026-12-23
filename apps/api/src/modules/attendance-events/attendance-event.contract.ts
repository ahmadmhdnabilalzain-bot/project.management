import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';
import { EARLIEST_ATTENDANCE_YEAR } from '../../platform/database/schema/index.js';
import { UNVERIFIED_REASONS, VERIFICATION_STATES } from './vocabulary.js';

export const EVENTS_PATH = '/v1/projects/{projectId}/attendance/events';

export const listEventsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
  /** A project day on the UAE calendar. Without it the newest events come first, of any day. */
  day: z.iso
    .date()
    .refine((day) => Number(day.slice(0, 4)) >= EARLIEST_ATTENDANCE_YEAR, 'before any attendance')
    .optional(),
});
export type ListEventsQuery = z.infer<typeof listEventsQuerySchema>;

export const attendanceEventSchema = z.strictObject({
  id: z.uuid(),
  deviceId: z.uuid(),
  /** What the device sent. It is shown when it is nobody on this project. */
  workerReference: z.string(),
  /** Only for the company that holds the worker; `null` for everyone else. */
  person: z.strictObject({ workerId: z.uuid(), fullName: z.string() }).nullable(),
  employerOrganisationId: z.uuid().nullable(),
  direction: z.enum(['in', 'out']),
  verificationMethod: z.enum(['device_verified', 'card', 'qr', 'manual']),
  deviceTime: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  verification: z.enum(VERIFICATION_STATES),
  unverifiedReason: z.enum(UNVERIFIED_REASONS).nullable(),
});
export type AttendanceEvent = z.infer<typeof attendanceEventSchema>;

export const attendanceEventListSchema = z.strictObject({
  data: z.array(attendanceEventSchema),
  page: z.strictObject({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type AttendanceEventList = z.infer<typeof attendanceEventListSchema>;

const invalid = {
  description: 'VALIDATION_FAILED, including CURSOR_INVALID.',
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
};

export const listEventsRoute = defineRoute({
  operationId: 'listAttendanceEvents',
  method: 'get',
  path: EVENTS_PATH,
  summary: 'The attendance events granted to your organisation, newest first (keyset pagination)',
  tags: ['attendance'],
  responses: {
    200: { description: 'A page of events.', schema: attendanceEventListSchema },
    400: invalid,
  },
});
