import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  DECISIONS,
  ENTRY_REASONS,
  REJECTION_REASONS,
  UNVERIFIED_REASONS,
  VERIFICATION_STATES,
  EARLIEST_ATTENDANCE_YEAR,
} from './constants.js';

export const EVENTS_PATH = '/v1/projects/{projectId}/attendance/events';

export const COSIGN_PATH = `${EVENTS_PATH}/{eventId}/cosign`;
export const REVIEW_QUEUE_PATH = '/v1/projects/{projectId}/attendance/review-queue';

/** A signed cursor carries its filters as hashes and stays well under this. */
const cursorSchema = z.string().max(600).optional();
const limitSchema = z.coerce.number().int().min(1).max(100).default(50);

export const listEventsQuerySchema = z.strictObject({
  limit: limitSchema,
  cursor: cursorSchema,
  /** A project day on the UAE calendar, by device time. Without it, events of any day. */
  day: z.iso
    .date()
    .refine((day) => Number(day.slice(0, 4)) >= EARLIEST_ATTENDANCE_YEAR, 'before any attendance')
    .optional(),
});
export type ListEventsQuery = z.infer<typeof listEventsQuerySchema>;

export const reviewQueueQuerySchema = z.strictObject({ limit: limitSchema, cursor: cursorSchema });
export type ReviewQueueQuery = z.infer<typeof reviewQueueQuerySchema>;

export const recordEntryRequestSchema = z
  .strictObject({
    workerId: z.uuid(),
    /** When the person arrived or left, by the word of the one typing. */
    occurredAt: z.iso
      .datetime()
      .refine((at) => Number(at.slice(0, 4)) >= EARLIEST_ATTENDANCE_YEAR, 'before any attendance'),
    direction: z.enum(['in', 'out']),
    reason: z.enum(ENTRY_REASONS),
    /** The event this entry corrects. Required with `WRONG_RECORD`, refused otherwise. */
    correctsEventId: z.uuid().optional(),
  })
  .refine((entry) => (entry.reason === 'WRONG_RECORD') === (entry.correctsEventId !== undefined), {
    path: ['correctsEventId'],
    error: 'required with WRONG_RECORD only',
  });
export type RecordEntryRequest = z.infer<typeof recordEntryRequestSchema>;

export const cosignRequestSchema = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.literal('confirmed') }),
  z.strictObject({ decision: z.literal('rejected'), reason: z.enum(REJECTION_REASONS) }),
]);
export type CosignRequest = z.infer<typeof cosignRequestSchema>;

export const attendanceEventSchema = z.strictObject({
  id: z.uuid(),
  source: z.enum(['device', 'hand']),
  /** Null for an entry typed by hand. */
  deviceId: z.uuid().nullable(),
  /** What the device sent (for a hand entry, the worker's id). Shown when it is nobody here. */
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
  entryReason: z.enum(ENTRY_REASONS).nullable(),
  correctsEventId: z.uuid().nullable(),
  decision: z
    .strictObject({
      decision: z.enum(DECISIONS),
      reason: z.enum(REJECTION_REASONS).nullable(),
      decidedAt: z.iso.datetime(),
    })
    .nullable(),
  /** What counts: `verification`, overridden by the decision. */
  effectiveState: z.enum([...VERIFICATION_STATES, 'rejected']),
});
export type AttendanceEvent = z.infer<typeof attendanceEventSchema>;

export const attendanceEventListSchema = z.strictObject({
  data: z.array(attendanceEventSchema),
  page: z.strictObject({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type AttendanceEventList = z.infer<typeof attendanceEventListSchema>;

export const reviewQueueSchema = z.strictObject({
  data: z.array(
    attendanceEventSchema.extend({
      /** The reader typed this entry, so somebody else has to decide it. */
      typedByYou: z.boolean(),
    }),
  ),
  page: attendanceEventListSchema.shape.page,
});
export type ReviewQueue = z.infer<typeof reviewQueueSchema>;
export type ReviewEntry = ReviewQueue['data'][number];

const problem = (description: string) => ({
  description,
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});
const invalid = problem('VALIDATION_FAILED, including CURSOR_INVALID.');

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

export const recordEntryRoute = defineRoute({
  operationId: 'recordAttendanceEntry',
  method: 'post',
  path: EVENTS_PATH,
  summary: 'Type an arrival or departure by hand, to be co-signed (Idempotency-Key required)',
  tags: ['attendance'],
  responses: {
    201: { description: 'Stored, waiting for a second person.', schema: attendanceEventSchema },
    400: problem('VALIDATION_FAILED.'),
    422: problem(
      'REFERENCE_INVALID (worker, corrected event), or VALIDATION_FAILED: the time lies ahead.',
    ),
  },
});

export const cosignEntryRoute = defineRoute({
  operationId: 'cosignAttendanceEntry',
  method: 'post',
  path: COSIGN_PATH,
  summary: 'Confirm or refuse an entry another person typed (Idempotency-Key required)',
  tags: ['attendance'],
  responses: {
    200: { description: 'The entry with its decision.', schema: attendanceEventSchema },
    400: problem('VALIDATION_FAILED.'),
    403: problem('FORBIDDEN: nobody co-signs what they typed, nor what nobody typed here.'),
    404: problem('No such event granted to your organisation.'),
    409: problem('CONFLICT: decided already, or the corrected event has a confirmed correction.'),
    422: problem('VALIDATION_FAILED: not an entry typed by hand.'),
  },
});

export const reviewQueueRoute = defineRoute({
  operationId: 'listAttendanceReviewQueue',
  method: 'get',
  path: REVIEW_QUEUE_PATH,
  summary: 'Your organisation’s hand entries that wait for a second person, oldest first',
  tags: ['attendance'],
  responses: {
    200: { description: 'A page of entries.', schema: reviewQueueSchema },
    400: invalid,
  },
});
