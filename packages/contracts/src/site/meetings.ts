import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import {
  ATTENDANCE_VALUES,
  MAX_MEETING_TEXT_LENGTH,
  MEETING_ACTIONS,
  MAX_MEETING_TITLE_LENGTH,
  MEETING_SERIES_STATUSES,
  MEETING_SERIES_TYPES,
  MEETING_STATUSES,
  SERIES_CODE_PATTERN,
} from './meeting-values.js';

const text = (max: number) => moneyFreeText(z.string().trim().min(1).max(max));
const title = text(MAX_MEETING_TITLE_LENGTH).nullable().default(null);
const detail = text(MAX_MEETING_TEXT_LENGTH).nullable().default(null);
const hasTitle = (value: { titleEn: string | null; titleAr: string | null }): boolean =>
  value.titleEn !== null || value.titleAr !== null;
const TITLE_NEEDED = { error: 'a title in English or Arabic is required', path: ['titleEn'] };
/** A link people are asked to click: https, and no sign-in name or password inside it. */
const isPlainHttpsUrl = (value: string): boolean => {
  if (!value.startsWith('https://') || !URL.canParse(value)) return false;
  const { username, password } = new URL(value);
  return username === '' && password === '';
};
const link = moneyFreeText(
  z
    .string()
    .trim()
    .max(MAX_MEETING_TEXT_LENGTH)
    .refine(isPlainHttpsUrl, 'must be an https address without a user name or password'),
)
  .nullable()
  .default(null);
export const paging = {
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
};
const timeOfDay = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);

export const inviteeSchema = z.strictObject({
  organisationId: z.uuid(),
  /** A person of that organisation; null invites the company. */
  userId: z.uuid().nullable().default(null),
  roleLabel: text(100).nullable().default(null),
});

export const createMeetingSeriesRequestSchema = z
  .strictObject({
    code: moneyFreeText(z.string().max(7).regex(new RegExp(SERIES_CODE_PATTERN))),
    type: z.enum(MEETING_SERIES_TYPES),
    titleEn: title,
    titleAr: title,
    /** `FREQ=WEEKLY` or `FREQ=MONTHLY`, with `;INTERVAL=1..12`; null is a single meeting. */
    recurrenceRrule: moneyFreeText(
      z
        .string()
        .max(40)
        .regex(/^FREQ=(WEEKLY|MONTHLY)(;INTERVAL=([1-9]|1[0-2]))?$/),
    )
      .nullable()
      .default(null),
    firstDate: z.iso.date(),
    time: timeOfDay,
    durationMin: z.int().min(5).max(720),
    venueText: detail,
    onlineLink: link,
    invitees: z
      .array(inviteeSchema)
      .min(1)
      .max(200)
      .refine(
        (list) =>
          new Set(list.map((item) => `${item.organisationId} ${item.userId}`)).size === list.length,
        'must not repeat an invitee',
      ),
  })
  .refine(hasTitle, TITLE_NEEDED);
export type CreateMeetingSeriesRequest = z.infer<typeof createMeetingSeriesRequestSchema>;

export const addAgendaItemRequestSchema = z
  .strictObject({
    titleEn: title,
    titleAr: title,
    timeMin: z.int().min(1).max(480).nullable().default(null),
  })
  .refine(hasTitle, TITLE_NEEDED);
export type AddAgendaItemRequest = z.infer<typeof addAgendaItemRequestSchema>;

export const cancelMeetingRequestSchema = z.strictObject({
  reason: text(MAX_MEETING_TEXT_LENGTH),
});
export type CancelMeetingRequest = z.infer<typeof cancelMeetingRequestSchema>;

export const rescheduleMeetingRequestSchema = z.strictObject({
  date: z.iso.date(),
  time: timeOfDay,
  reason: text(MAX_MEETING_TEXT_LENGTH),
  /** Needed to move a meeting onto a weekend or holiday. */
  acknowledgeNonWorkingDay: z.boolean().default(false),
});
export type RescheduleMeetingRequest = z.infer<typeof rescheduleMeetingRequestSchema>;

export const endMeetingSeriesRequestSchema = z.strictObject({
  reason: text(MAX_MEETING_TEXT_LENGTH),
});
export type EndMeetingSeriesRequest = z.infer<typeof endMeetingSeriesRequestSchema>;

export const meetingSeriesSchema = z.object({
  id: z.uuid(),
  status: z.enum(MEETING_SERIES_STATUSES),
  rowVersion: z.int().min(1),
  /** The meetings that had not started, cancelled by this command. */
  cancelledMeetingIds: z.array(z.uuid()),
});
export type MeetingSeriesResponse = z.infer<typeof meetingSeriesSchema>;

export const recordAttendanceRequestSchema = z.strictObject({
  entries: z
    .array(z.strictObject({ attendeeId: z.uuid(), attendance: z.enum(ATTENDANCE_VALUES) }))
    .min(1)
    .max(200),
});
export type RecordAttendanceRequest = z.infer<typeof recordAttendanceRequestSchema>;

export const meetingSchema = z.object({
  id: z.uuid(),
  seriesId: z.uuid(),
  ref: z.string(),
  sequenceNo: z.int(),
  date: z.iso.date(),
  scheduledAt: z.iso.datetime(),
  status: z.enum(MEETING_STATUSES),
  /** The date falls on a weekend or holiday: the chair moves it or keeps it. */
  needsMove: z.boolean(),
  cancelReason: z.string().nullable(),
  venueText: z.string().nullable(),
  onlineLink: z.string().nullable(),
  chairOrganisationId: z.uuid(),
  rowVersion: z.int().min(1),
});
export type MeetingResponse = z.infer<typeof meetingSchema>;

export const meetingDetailSchema = meetingSchema.extend({
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  seriesStatus: z.enum(MEETING_SERIES_STATUSES),
  /** The version `If-Match` takes on a command on the series. */
  seriesRowVersion: z.int().min(1),
  agenda: z.array(
    z.object({
      id: z.uuid(),
      seq: z.int(),
      titleEn: z.string().nullable(),
      titleAr: z.string().nullable(),
      timeMin: z.int().nullable(),
    }),
  ),
  attendees: z.array(
    z.object({
      id: z.uuid(),
      organisationId: z.uuid(),
      userId: z.uuid().nullable(),
      roleLabel: z.string().nullable(),
      attendance: z.enum(ATTENDANCE_VALUES).nullable(),
    }),
  ),
});
export type MeetingDetailResponse = z.infer<typeof meetingDetailSchema>;

export const listMeetingsQuerySchema = z.strictObject({
  seriesId: z.uuid().optional(),
  status: z.enum(MEETING_STATUSES).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  ...paging,
});
export type ListMeetingsQuery = z.infer<typeof listMeetingsQuerySchema>;
/** A company as a screen names it: the Arabic name where it is on record. */
const companyName = { nameEn: z.string(), nameAr: z.string().nullable() };
export const meetingCompanyNameSchema = z.object(companyName);
export type MeetingCompanyName = z.infer<typeof meetingCompanyNameSchema>;

export const meetingListItemSchema = meetingSchema.extend({
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  chairName: meetingCompanyNameSchema,
  /** The date is a weekend or holiday, whether or not the chair has accepted it. */
  nonWorkingDay: z.boolean(),
});
export type MeetingListItem = z.infer<typeof meetingListItemSchema>;
export const meetingListSchema = z.object({
  items: z.array(meetingListItemSchema),
  nextCursor: z.string().nullable(),
  /** The caller may start a series on this project. */
  canCreate: z.boolean(),
});
export type MeetingListResponse = z.infer<typeof meetingListSchema>;

/** One meeting as its page shows it: the record, its names and what the caller may do now. */
export const meetingPageSchema = meetingDetailSchema.extend({
  chairName: meetingCompanyNameSchema,
  nonWorkingDay: z.boolean(),
  actions: z.array(z.enum(MEETING_ACTIONS)),
  attendees: z.array(
    meetingDetailSchema.shape.attendees.element.extend({
      organisationName: meetingCompanyNameSchema,
      /** Only for a person of the caller's own company (RULINGS section 14). */
      personName: z.string().nullable(),
      isCaller: z.boolean(),
    }),
  ),
});
export type MeetingPageResponse = z.infer<typeof meetingPageSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const NOT_FOUND = problem('No such project or meeting for this caller.');
const COMMAND_ERRORS = {
  403: problem('Only the chair organisation changes a meeting.'),
  404: NOT_FOUND,
  409: problem(
    'STALE_VERSION: the meeting changed since it was read. CONFLICT: the series has a meeting on that date.',
  ),
  422: problem('MEETING_STATE_INVALID, ATTENDANCE_INCOMPLETE, or MONEY_IN_TEXT.'),
  428: problem('A change needs `If-Match`.'),
};
const BASE = '/v1/projects/{projectId}';
const meetingResult = { 200: { description: 'The meeting.', schema: meetingDetailSchema } };

export const createMeetingSeriesRoute = defineRoute({
  operationId: 'createMeetingSeries',
  method: 'post',
  path: `${BASE}/meeting-series`,
  summary:
    "Start a meeting series chaired by the caller's organisation, with its first meeting (Idempotency-Key required)",
  tags: ['site'],
  responses: {
    201: { description: 'The first meeting.', schema: meetingDetailSchema },
    403: COMMAND_ERRORS[403],
    404: NOT_FOUND,
    400: problem('The body or the `Idempotency-Key` is missing or not valid.'),
    409: problem(
      'CONFLICT: the code is already used by your organisation, or the key is in progress.',
    ),
    422: problem('MONEY_IN_TEXT, or the key was reused.'),
  },
});
export const listMeetingsRoute = defineRoute({
  operationId: 'listMeetings',
  method: 'get',
  path: `${BASE}/meetings`,
  summary: "Meetings the caller's organisation is granted on, oldest first",
  tags: ['site'],
  responses: { 200: { description: 'The meetings.', schema: meetingListSchema }, 404: NOT_FOUND },
});
export const getMeetingRoute = defineRoute({
  operationId: 'getMeeting',
  method: 'get',
  path: `${BASE}/meetings/{meetingId}`,
  summary: 'One meeting with its agenda, attendees and the actions open to the caller',
  tags: ['site'],
  responses: {
    200: { description: 'The meeting.', schema: meetingPageSchema },
    404: NOT_FOUND,
  },
});
export const meetingInvitationRoute = defineRoute({
  operationId: 'getMeetingInvitation',
  method: 'get',
  path: `${BASE}/meetings/{meetingId}/invitation.ics`,
  summary: 'The calendar file of one meeting: title, time and place only',
  tags: ['site'],
  responses: {
    200: { description: 'iCalendar file.', schema: z.string(), contentType: 'text/calendar' },
    404: NOT_FOUND,
  },
});
const command = <const P extends string>(
  operationId: string,
  method: 'post' | 'put',
  path: P,
  summary: string,
) =>
  defineRoute({
    operationId,
    method,
    path: `${BASE}/meetings/{meetingId}${path}`,
    summary: method === 'post' ? `${summary} (Idempotency-Key required)` : summary,
    tags: ['site'],
    responses: { ...meetingResult, ...COMMAND_ERRORS },
  });
export const endMeetingSeriesRoute = defineRoute({
  operationId: 'endMeetingSeries',
  method: 'post',
  path: `${BASE}/meeting-series/{seriesId}/end`,
  summary:
    'End a series and cancel its meetings that have not started (Idempotency-Key and If-Match required)',
  tags: ['site'],
  responses: {
    200: { description: 'The ended series.', schema: meetingSeriesSchema },
    400: problem('The body or the `Idempotency-Key` is missing or not valid.'),
    403: problem('Your organisation may only read this project.'),
    404: problem('No such project or series for this caller.'),
    409: problem('STALE_VERSION: the series changed since it was read, or the key is in progress.'),
    422: problem('MEETING_STATE_INVALID, MONEY_IN_TEXT, or the key was reused.'),
    428: problem('A change needs `If-Match`.'),
  },
});
export const addAgendaItemRoute = command(
  'addAgendaItem',
  'post',
  '/agenda-items',
  'Add an agenda item',
);
export const issueAgendaRoute = command('issueAgenda', 'post', '/issue-agenda', 'Issue the agenda');
export const openMeetingRoute = command('openMeeting', 'post', '/open', 'Open the meeting');
export const closeMeetingRoute = command('closeMeeting', 'post', '/close', 'Close it as held');
export const cancelMeetingRoute = command('cancelMeeting', 'post', '/cancel', 'Cancel it');
export const rescheduleMeetingRoute = command(
  'rescheduleMeeting',
  'post',
  '/reschedule',
  'Move it to another date and time',
);
export const recordAttendanceRoute = command(
  'recordAttendance',
  'put',
  '/attendance',
  'Record who came',
);

export const meetingChoicesSchema = z.object({
  /** Today on site, the earliest first date of a series. */
  today: z.iso.date(),
  companies: z.array(z.object({ organisationId: z.uuid(), ...companyName, isOwn: z.boolean() })),
  /** People of the caller's own company only (RULINGS section 14). */
  people: z.array(z.object({ userId: z.uuid(), name: z.string() })),
});
export type MeetingChoicesResponse = z.infer<typeof meetingChoicesSchema>;
export const meetingChoicesRoute = defineRoute({
  operationId: 'getMeetingChoices',
  method: 'get',
  path: `${BASE}/meeting-choices`,
  summary: "Who the caller's company may invite to a new meeting series",
  tags: ['site'],
  responses: {
    200: { description: 'Companies on the project and own people.', schema: meetingChoicesSchema },
    403: problem('Your organisation may only read this project.'),
    404: NOT_FOUND,
  },
});
