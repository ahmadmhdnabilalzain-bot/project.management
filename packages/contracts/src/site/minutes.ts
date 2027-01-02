import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import { ATTENDANCE_VALUES, MAX_MEETING_TEXT_LENGTH } from './meeting-values.js';
import {
  DECIDING_PARTY_CLASSES,
  MAX_MINUTE_ITEMS,
  MEETING_ACTION_STATUSES,
  MINUTE_ITEM_KINDS,
  MINUTE_VISIBILITIES,
  MINUTES_COMMANDS,
  MINUTES_COMMENT_LANGUAGES,
  MINUTES_COMMENT_STATUSES,
  MINUTES_STATUSES,
  NO_COPY_REASONS,
} from './minutes-values.js';
import { meetingCompanyNameSchema } from './meetings.js';

const text = moneyFreeText(z.string().trim().min(1).max(MAX_MEETING_TEXT_LENGTH))
  .nullable()
  .default(null);

/** What a company is asked to do. The check is by the company that issues unless another is named. */
export const minuteActionInputSchema = z.strictObject({
  organisationId: z.uuid(),
  /** A person of that company who attended the meeting; null asks the company. */
  userId: z.uuid().nullable().default(null),
  dueOn: z.iso.date(),
  checkOrganisationId: z.uuid().nullable().default(null),
  /** The day of the check; the due date unless a later day is named. */
  checkOn: z.iso.date().nullable().default(null),
});

export const minuteItemInputSchema = z
  .strictObject({
    /** Stays the same across the versions of the minutes. */
    itemKey: z.uuid(),
    kind: z.enum(MINUTE_ITEM_KINDS),
    textEn: text,
    textAr: text,
    decidedByPartyClass: z.enum(DECIDING_PARTY_CLASSES).nullable().default(null),
    contractualFlag: z.boolean().default(false),
    visibility: z.enum(MINUTE_VISIBILITIES).default('attendees_and_tagged'),
    taggedOrganisationIds: z.array(z.uuid()).max(20).default([]),
    /** A commercial matter is recorded elsewhere; never an amount here. */
    hasCost: z.boolean().default(false),
    action: minuteActionInputSchema.nullable().default(null),
  })
  .refine((item) => item.textEn !== null || item.textAr !== null, {
    error: 'text in English or Arabic is required',
    path: ['textEn'],
  })
  .refine((item) => item.kind === 'decision' || !item.contractualFlag, {
    error: 'only a decision is contractual',
    path: ['contractualFlag'],
  })
  .refine((item) => item.kind === 'action' || item.action === null, {
    error: 'only an action item asks a company to act',
    path: ['action'],
  });
export type MinuteItemInput = z.infer<typeof minuteItemInputSchema>;

export const putMinutesDraftRequestSchema = z.strictObject({
  items: z
    .array(minuteItemInputSchema)
    .max(MAX_MINUTE_ITEMS)
    .refine(
      // The database reads a key without regard to capital letters, so the check does too.
      (items) => new Set(items.map((item) => item.itemKey.toLowerCase())).size === items.length,
      'must not repeat an item',
    ),
});
export type PutMinutesDraftRequest = z.infer<typeof putMinutesDraftRequestSchema>;

export const meetingActionSchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  meetingId: z.uuid(),
  textEn: z.string().nullable(),
  textAr: z.string().nullable(),
  organisationId: z.uuid(),
  organisationName: meetingCompanyNameSchema,
  /** The company without a login this one acts for. */
  forOrganisationName: meetingCompanyNameSchema.nullable(),
  personName: z.string().nullable(),
  dueOn: z.iso.date(),
  checkOrganisationId: z.uuid(),
  checkOrganisationName: meetingCompanyNameSchema,
  checkOn: z.iso.date(),
  hasCost: z.boolean(),
  status: z.enum(MEETING_ACTION_STATUSES),
  seriesId: z.uuid(),
  /** Not reported done and the date it was due has passed, on the project's calendar. */
  overdue: z.boolean(),
  flagged: z.boolean(),
  /** The version `If-Match` takes on a step of the action. */
  rowVersion: z.int().min(1),
});
export type MeetingActionResponse = z.infer<typeof meetingActionSchema>;

const issuedItemSchema = z.object({
  itemKey: z.uuid(),
  seq: z.int(),
  kind: z.enum(MINUTE_ITEM_KINDS),
  textEn: z.string().nullable(),
  textAr: z.string().nullable(),
  decidedByPartyClass: z.enum(DECIDING_PARTY_CLASSES).nullable(),
  contractualFlag: z.boolean(),
  visibility: z.enum(MINUTE_VISIBILITIES),
  hasCost: z.boolean(),
  action: meetingActionSchema.nullable(),
});

const commentText = moneyFreeText(z.string().trim().min(1).max(MAX_MEETING_TEXT_LENGTH));

const minutesCommentSchema = z.object({
  id: z.uuid(),
  /** The item the comment is on; null for the minutes as a whole. */
  itemKey: z.uuid().nullable(),
  organisationName: meetingCompanyNameSchema,
  byName: z.string(),
  text: z.string(),
  language: z.enum(MINUTES_COMMENT_LANGUAGES),
  createdAt: z.iso.datetime(),
  status: z.enum(MINUTES_COMMENT_STATUSES),
  resolutionNote: z.string().nullable(),
});
export type MinutesComment = z.infer<typeof minutesCommentSchema>;

/** One issued version as the caller's company reads it: only the items it was given. */
export const issuedMinutesSchema = z.object({
  id: z.uuid(),
  meetingId: z.uuid(),
  meetingRef: z.string(),
  heldOn: z.iso.date(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  versionNo: z.int().min(1),
  status: z.enum(MINUTES_STATUSES),
  issuedAt: z.iso.datetime(),
  /** Who of the chair company approved, and when; null while the minutes wait. */
  approval: z.object({ approvedAt: z.iso.datetime(), approvedByName: z.string() }).nullable(),
  /** The approval step the caller may decide now (`decideWorkflowStepRoute`), or null. */
  openStep: z.object({ stepId: z.uuid(), rowVersion: z.int() }).nullable(),
  commentWindowClosesAt: z.iso.datetime().nullable(),
  /** The caller may add a comment now. */
  canComment: z.boolean(),
  /** The caller may answer the open comments. */
  canResolve: z.boolean(),
  /** The caller's company's own comments, or every comment for the chair company. */
  comments: z.array(minutesCommentSchema),
  attendees: z.array(
    z.object({
      organisationId: z.uuid(),
      organisationName: meetingCompanyNameSchema,
      /** Null for a company invited without a named person. */
      personName: z.string().nullable(),
      attendance: z.enum(ATTENDANCE_VALUES),
    }),
  ),
  items: z.array(issuedItemSchema),
  /** Companies that were to have a copy and could not be given one when it was issued. */
  withoutCopy: z.array(
    z.object({
      organisationId: z.uuid(),
      organisationName: meetingCompanyNameSchema,
      reason: z.enum(NO_COPY_REASONS),
      /** The caller may give the copy now: the company is active again. */
      mayGive: z.boolean(),
    }),
  ),
});
export type IssuedMinutesResponse = z.infer<typeof issuedMinutesSchema>;

export const meetingMinutesSchema = z.object({
  meetingId: z.uuid(),
  /** Only for a person who may write the minutes of this meeting. */
  draft: z
    .object({
      rowVersion: z.int().min(1),
      items: z.array(minuteItemInputSchema),
      /** Who can be asked or tagged: the companies taking part now. */
      companies: z.array(
        z.object({
          organisationId: z.uuid(),
          name: meetingCompanyNameSchema,
          /** False for a company the main contractor acts for. */
          hasLogin: z.boolean(),
        }),
      ),
      /** The people who attended, who an action may name. Issued minutes print the same names. */
      people: z.array(z.object({ userId: z.uuid(), organisationId: z.uuid(), name: z.string() })),
    })
    .nullable(),
  issued: issuedMinutesSchema.nullable(),
  /** Actions of earlier meetings of the series that are not accepted yet, under their number. */
  carriedActions: z.array(meetingActionSchema),
  actions: z.array(z.enum(MINUTES_COMMANDS)),
});
export type MeetingMinutesResponse = z.infer<typeof meetingMinutesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const NOT_FOUND = problem('No such meeting or minutes for this caller.');
const COMMAND_ERRORS = {
  403: problem('Only the company that runs the series writes its minutes.'),
  404: NOT_FOUND,
  409: problem('STALE_VERSION, or the minutes are already started or issued.'),
  422: problem('MEETING_STATE_INVALID, ACTION_OWNER_INVALID, MINUTES_INVALID or MONEY_IN_TEXT.'),
  428: problem('A change needs `If-Match`.'),
};
const BASE = '/v1/projects/{projectId}';
const minutes = { description: 'The minutes of the meeting.', schema: meetingMinutesSchema };

export const getMeetingMinutesRoute = defineRoute({
  operationId: 'getMeetingMinutes',
  method: 'get',
  path: `${BASE}/meetings/{meetingId}/minutes`,
  summary: 'The draft and the issued minutes of one meeting, as the caller may read them',
  tags: ['site'],
  responses: { 200: minutes, 404: NOT_FOUND },
});
export const startMinutesRoute = defineRoute({
  operationId: 'startMinutes',
  method: 'post',
  path: `${BASE}/meetings/{meetingId}/minutes`,
  summary: 'Start the draft minutes (Idempotency-Key required)',
  tags: ['site'],
  responses: { 201: minutes, ...COMMAND_ERRORS },
});
export const putMinutesDraftRoute = defineRoute({
  operationId: 'putMinutesDraft',
  method: 'put',
  path: `${BASE}/meetings/{meetingId}/minutes/draft`,
  summary: 'Replace the items of the draft minutes (If-Match required)',
  tags: ['site'],
  responses: { 200: minutes, ...COMMAND_ERRORS },
});
export const issueMinutesRoute = defineRoute({
  operationId: 'issueMinutes',
  method: 'post',
  path: `${BASE}/meetings/{meetingId}/minutes/issue`,
  summary: 'Issue the minutes for comment (Idempotency-Key and If-Match required)',
  tags: ['site'],
  responses: { 200: minutes, ...COMMAND_ERRORS },
});
export const latestMinutesSchema = z.object({
  /**
   * The issued minutes of the latest held meeting among those the caller's company was given an
   * item of; null when there are none, whatever else was issued.
   */
  latest: issuedMinutesSchema.nullable(),
});
export type LatestMinutesResponse = z.infer<typeof latestMinutesSchema>;

export const getLatestMinutesRoute = defineRoute({
  operationId: 'getLatestMinutes',
  method: 'get',
  path: `${BASE}/minutes/latest`,
  summary: 'The latest issued minutes the caller may read, also for a company that was not invited',
  tags: ['site'],
  responses: {
    200: { description: 'The minutes, or null.', schema: latestMinutesSchema },
    404: problem('No such project for this caller.'),
  },
});

export const getMinutesRoute = defineRoute({
  operationId: 'getMinutes',
  method: 'get',
  path: `${BASE}/minutes/{minutesId}`,
  summary: 'Issued minutes by their own id, for a company that was given items of them',
  tags: ['site'],
  responses: {
    200: { description: 'The minutes.', schema: issuedMinutesSchema },
    404: NOT_FOUND,
  },
});
export const giveMinutesCopyRequestSchema = z.strictObject({ organisationId: z.uuid() });
export type GiveMinutesCopyRequest = z.infer<typeof giveMinutesCopyRequestSchema>;

export const giveMinutesCopyRoute = defineRoute({
  operationId: 'giveMinutesCopy',
  method: 'post',
  path: `${BASE}/minutes/{minutesId}/copies`,
  summary: 'Give a company that is active again the copy it missed (Idempotency-Key required)',
  tags: ['site'],
  responses: {
    200: { description: 'The minutes.', schema: issuedMinutesSchema },
    ...COMMAND_ERRORS,
  },
});

export const addMinutesCommentRequestSchema = z.strictObject({
  itemKey: z.uuid().nullable().default(null),
  text: commentText,
  language: z.enum(MINUTES_COMMENT_LANGUAGES),
});
export type AddMinutesCommentRequest = z.infer<typeof addMinutesCommentRequestSchema>;

export const resolveMinutesCommentRequestSchema = z
  .strictObject({
    status: z.enum(['accepted', 'rejected']),
    note: commentText.nullable().default(null),
  })
  .refine((answer) => answer.status === 'accepted' || answer.note !== null, {
    error: 'a rejection needs a reason',
    path: ['note'],
  });
export type ResolveMinutesCommentRequest = z.infer<typeof resolveMinutesCommentRequestSchema>;

export const addMinutesCommentRoute = defineRoute({
  operationId: 'addMinutesComment',
  method: 'post',
  path: `${BASE}/minutes/{minutesId}/comments`,
  summary: 'Comment on issued minutes while the window is open (Idempotency-Key required)',
  tags: ['site'],
  responses: {
    201: { description: 'The minutes.', schema: issuedMinutesSchema },
    403: problem('The company that issued the minutes does not comment on them.'),
    404: NOT_FOUND,
    422: problem('COMMENT_WINDOW_CLOSED, REFERENCE_INVALID or MONEY_IN_TEXT.'),
  },
});
export const resolveMinutesCommentRoute = defineRoute({
  operationId: 'resolveMinutesComment',
  method: 'patch',
  path: `${BASE}/minutes-comments/{commentId}`,
  summary: 'Answer a comment; the company that issued the minutes only',
  tags: ['site'],
  responses: {
    200: { description: 'The minutes.', schema: issuedMinutesSchema },
    403: problem('Only the company that issued the minutes answers a comment.'),
    404: NOT_FOUND,
    422: problem('MINUTES_COMMENT_RESOLVED or MONEY_IN_TEXT.'),
  },
});
