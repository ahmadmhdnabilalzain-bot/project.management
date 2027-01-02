import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { EARLIEST_ATTENDANCE_YEAR, UNVERIFIED_REASONS } from './constants.js';

/**
 * Who is on site, late or absent, as the caller's own company may see it (design
 * `docs/design/06-site-attendance.md` section 9). A name is given only for a worker the company
 * holds; another company's worker recorded at its gate has `person: null`. `deviceName` is the gate
 * of that swipe, also another company's: the holder of a worker needs it in an emergency.
 */

export const PRESENCE_PATH = '/v1/projects/{projectId}/attendance/presence';
export const MUSTER_PATH = '/v1/projects/{projectId}/attendance/muster';
export const LATE_PATH = '/v1/projects/{projectId}/attendance/late';
export const ABSENT_PATH = '/v1/projects/{projectId}/attendance/absent';
export const MANPOWER_PATH = '/v1/projects/{projectId}/attendance/manpower';

export const presenceQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type PresenceQuery = z.infer<typeof presenceQuerySchema>;

export const dayQuerySchema = z.strictObject({
  /** A project day on the UAE calendar. Without it, today. */
  day: z.iso
    .date()
    .refine((day) => Number(day.slice(0, 4)) >= EARLIEST_ATTENDANCE_YEAR, 'before any attendance')
    .optional(),
});
export type DayQuery = z.infer<typeof dayQuerySchema>;

const personSchema = z.strictObject({ workerId: z.uuid(), fullName: z.string() });

const presentSchema = z.strictObject({
  eventId: z.uuid(),
  /** What the device sent, or the worker's id for a hand entry. */
  workerReference: z.string(),
  /** Null unless the caller's company holds the worker. */
  person: personSchema.nullable(),
  employerOrganisationId: z.uuid().nullable(),
  /** The gate; null for an entry typed by hand. */
  deviceId: z.uuid().nullable(),
  deviceName: z.string().nullable(),
  /** The arrival that puts the person on the list. */
  since: z.iso.datetime(),
  assurance: z
    .enum(['device_verified', 'attended_qr', 'unattended_qr', 'vendor_asserted'])
    .nullable(),
});
export type Present = z.infer<typeof presentSchema>;

/** `complete` false: there were more swipes than one answer reads, so people may be missing. */
const complete = z.boolean();

export const presenceSchema = z.strictObject({
  at: z.iso.datetime(),
  data: z.array(presentSchema),
  page: z.strictObject({ limit: z.number().int(), nextCursor: z.string().nullable() }),
  complete,
});
export type Presence = z.infer<typeof presenceSchema>;

export const musterSchema = z.strictObject({
  at: z.iso.datetime(),
  /** Recognised by the device. The only list that is counted. */
  accountedFor: z.array(presentSchema),
  /** A card, an unattended code or a hand entry. */
  lowAssurance: z.array(presentSchema),
  /** Possibly on site: an arrival nobody has confirmed. */
  unconfirmed: z.array(presentSchema.extend({ reason: z.enum(UNVERIFIED_REASONS).nullable() })),
  /**
   * Came in on an earlier day and no exit followed: still to be found, and in none of the lists
   * above. They leave only when an exit is recorded, by a gate or by hand.
   */
  noExit: z.array(presentSchema.extend({ reason: z.enum(UNVERIFIED_REASONS).nullable() })),
  /** The active gates the caller's company runs, with when a new swipe last came from each. */
  gates: z.array(
    z.strictObject({
      deviceId: z.uuid(),
      name: z.string(),
      lastReceivedAt: z.iso.datetime().nullable(),
      /** Nothing for longer than the limit: its arrivals may be missing from the lists. */
      silent: z.boolean(),
    }),
  ),
  /** Silent gates of other companies: a number only, their people may be the caller's. */
  otherSilentGates: z.number().int().nonnegative(),
  /** False when a gate is silent, or there were more swipes than one answer reads. */
  complete: z.boolean(),
});
export type Muster = z.infer<typeof musterSchema>;

const day = z.iso.date();

export const lateSchema = z.strictObject({
  day,
  workingDay: z.boolean(),
  lateAfter: z.iso.datetime(),
  /** The caller's own workers only: lateness is not a gate's business. */
  data: z.array(
    z.strictObject({
      person: personSchema,
      employerOrganisationId: z.uuid(),
      arrivedAt: z.iso.datetime(),
    }),
  ),
  complete,
});
export type Late = z.infer<typeof lateSchema>;

export const absentSchema = z.strictObject({
  day,
  workingDay: z.boolean(),
  absentAt: z.iso.datetime(),
  /** Before `absentAt` nobody is absent yet and the list is empty. */
  due: z.boolean(),
  data: z.array(
    z.strictObject({
      person: personSchema,
      employerOrganisationId: z.uuid(),
      tradeCode: z.string(),
      pendingConfirmation: z.boolean(),
    }),
  ),
  complete,
});
export type Absent = z.infer<typeof absentSchema>;

export const manpowerSchema = z.strictObject({
  day,
  /** The caller's own workers with a verified arrival that day, by employer and trade. */
  lines: z.array(
    z.strictObject({
      employerOrganisationId: z.uuid(),
      /** Null: no assignment covers the day. */
      tradeCode: z.string().nullable(),
      people: z.number().int().positive(),
    }),
  ),
  total: z.number().int().nonnegative(),
  complete,
});
export type Manpower = z.infer<typeof manpowerSchema>;

const problem = (description: string) => ({
  description,
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});
const refusals = {
  400: problem('A query value or the cursor is not valid.'),
  401: problem('No session.'),
  403: problem('The caller lacks attendance_event:view.'),
  404: problem('No such project for the caller.'),
};

const shared = { method: 'get', tags: ['attendance'] } as const;

export const presenceRoute = defineRoute({
  ...shared,
  operationId: 'listAttendancePresence',
  path: PRESENCE_PATH,
  summary: 'Who is on site now, newest arrival first',
  responses: {
    200: { description: 'A page of people on site.', schema: presenceSchema },
    ...refusals,
  },
});

export const musterRoute = defineRoute({
  ...shared,
  operationId: 'getAttendanceMuster',
  path: MUSTER_PATH,
  summary: 'The evacuation list: accounted for, low assurance and not confirmed',
  responses: { 200: { description: 'The three lists.', schema: musterSchema }, ...refusals },
});

export const lateRoute = defineRoute({
  ...shared,
  operationId: 'listLateWorkers',
  path: LATE_PATH,
  summary: "The caller's own workers who arrived late on a day",
  responses: { 200: { description: 'Late arrivals.', schema: lateSchema }, ...refusals },
});

export const absentRoute = defineRoute({
  ...shared,
  operationId: 'listAbsentWorkers',
  path: ABSENT_PATH,
  summary: "The caller's own workers with no arrival on a day",
  responses: { 200: { description: 'Absent workers.', schema: absentSchema }, ...refusals },
});

export const manpowerRoute = defineRoute({
  ...shared,
  operationId: 'getAttendanceManpower',
  path: MANPOWER_PATH,
  summary: "The caller's own people on site on a day, by employer and trade",
  responses: { 200: { description: 'Counts by trade.', schema: manpowerSchema }, ...refusals },
});
