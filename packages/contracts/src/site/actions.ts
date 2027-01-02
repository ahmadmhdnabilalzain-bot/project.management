import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import { MAX_MEETING_TEXT_LENGTH } from './meeting-values.js';
import { meetingCompanyNameSchema, paging } from './meetings.js';
import { meetingActionSchema } from './minutes.js';
import { MEETING_ACTION_COMMANDS, MEETING_ACTION_EVENT_KINDS } from './minutes-values.js';

const note = moneyFreeText(z.string().trim().min(1).max(MAX_MEETING_TEXT_LENGTH));

/** What was done, or why it is not accepted: asked for. */
export const actionNoteRequestSchema = z.strictObject({ note });
export type ActionNoteRequest = z.infer<typeof actionNoteRequestSchema>;

/** A word that may come with accepting or flagging. */
export const actionRemarkRequestSchema = z.strictObject({ note: note.nullable().default(null) });
export type ActionRemarkRequest = z.infer<typeof actionRemarkRequestSchema>;

export const meetingActionDetailSchema = meetingActionSchema.extend({
  /** The issued minutes that asked for it, readable by every company given the action. */
  minutesId: z.uuid().nullable(),
  history: z.array(
    z.object({
      kind: z.enum(MEETING_ACTION_EVENT_KINDS),
      note: z.string().nullable(),
      organisationName: meetingCompanyNameSchema,
      at: z.iso.datetime(),
      /** Accepted by the company that did it, by the person who reported it or without a report. */
      selfChecked: z.boolean(),
    }),
  ),
  /** What the caller may do with the action now. */
  actions: z.array(z.enum(MEETING_ACTION_COMMANDS)),
});
export type MeetingActionDetailResponse = z.infer<typeof meetingActionDetailSchema>;

export const listMeetingActionsQuerySchema = z.strictObject({
  seriesId: z.uuid().optional(),
  /** Leave out the accepted ones. */
  open: z.stringbool().optional(),
  ...paging,
});
export type ListMeetingActionsQuery = z.infer<typeof listMeetingActionsQuerySchema>;

export const meetingActionListSchema = z.object({
  items: z.array(meetingActionSchema),
  nextCursor: z.string().nullable(),
});
export type MeetingActionListResponse = z.infer<typeof meetingActionListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const NOT_FOUND = problem('No such action for this caller.');
const BASE = '/v1/projects/{projectId}/meeting-actions';
const detail = { description: 'The action.', schema: meetingActionDetailSchema };

export const listMeetingActionsRoute = defineRoute({
  operationId: 'listMeetingActions',
  method: 'get',
  path: BASE,
  summary: "Actions the caller's company was given, earliest due date first",
  tags: ['site'],
  responses: {
    200: { description: 'The actions.', schema: meetingActionListSchema },
    404: NOT_FOUND,
  },
});
export const getMeetingActionRoute = defineRoute({
  operationId: 'getMeetingAction',
  method: 'get',
  path: `${BASE}/{actionId}`,
  summary: 'One action with its history and what the caller may do',
  tags: ['site'],
  responses: { 200: detail, 404: NOT_FOUND },
});

const command = <const P extends string>(operationId: string, path: P, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${BASE}/{actionId}/${path}`,
    summary: `${summary} (Idempotency-Key and If-Match required)`,
    tags: ['site'],
    responses: {
      200: detail,
      403: problem('Your company or your role does not take this step.'),
      404: NOT_FOUND,
      409: problem('STALE_VERSION: the action changed since it was read.'),
      422: problem('ACTION_STATE_INVALID or MONEY_IN_TEXT.'),
      428: problem('A change needs `If-Match`.'),
    },
  });

export const reportActionDoneRoute = command(
  'reportActionDone',
  'report-done',
  'The company that acts says it is done',
);
export const acceptActionRoute = command(
  'acceptAction',
  'accept',
  'The checking company accepts it',
);
export const sendActionBackRoute = command(
  'sendActionBack',
  'send-back',
  'The checking company sends it back, with a reason',
);
export const flagActionRoute = command(
  'flagAction',
  'flag',
  'The checking company flags it as not done',
);
