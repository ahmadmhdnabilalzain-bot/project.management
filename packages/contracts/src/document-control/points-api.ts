import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { reviewDraftsSchema } from '../workflow/decision.js';
import { visibleTextSchema } from '../visible-text.js';
import { MARKUP_LIMITS } from './markup.js';
import { commentAnchorSchema } from './markup-api.js';

/**
 * Closing out the comments and marks of a review before a new revision
 * (docs/design/comment-closeout.md). A **point** is a sealed comment that asks for action, or a
 * sealed mark, of a reviewing step. The submitter answers it on the draft of the next revision;
 * the reviewer closes or reopens the answer, privately until the decision.
 */

export const POINT_RESPONSES = ['done', 'not_done'] as const;
export type PointResponse = (typeof POINT_RESPONSES)[number];
export const POINT_VERDICTS = ['close', 'reopen'] as const;
export type PointVerdict = (typeof POINT_VERDICTS)[number];
/** `open`: waits for an answer. `answered`: waits for the reviewer. */
export const POINT_STATES = ['open', 'answered', 'closed'] as const;
export type PointState = (typeof POINT_STATES)[number];
export const POINT_KINDS = ['comment', 'mark'] as const;
export type PointKind = (typeof POINT_KINDS)[number];

export const POINT_LIMITS = { textLength: 2_000, perBulkAnswer: 500 } as const;

const words = visibleTextSchema(POINT_LIMITS.textLength);

export const pointAnswerSchema = z.object({
  revisionNo: z.number().int(),
  response: z.enum(POINT_RESPONSES),
  body: z.string(),
  /** A file of that revision, and the page of it. */
  fileId: z.uuid().nullable(),
  page: z.number().int().nullable(),
  organisationName: z.string(),
  /** The person, told to their own company only; null to every other. */
  authorName: z.string().nullable(),
  /** `If-Match` to change or remove it; null once that revision has been sent. */
  rowVersion: z.number().int().nullable(),
});
export type PointAnswer = z.infer<typeof pointAnswerSchema>;

export const pointVerdictSchema = z.object({
  revisionNo: z.number().int(),
  verdict: z.enum(POINT_VERDICTS),
  note: z.string().nullable(),
  organisationName: z.string(),
});
export type SealedPointVerdict = z.infer<typeof pointVerdictSchema>;

export const pointSchema = z.object({
  /** The id of the comment or of the mark. */
  pointId: z.uuid(),
  kind: z.enum(POINT_KINDS),
  /** The revision it was made on. */
  revisionNo: z.number().int(),
  organisationName: z.string(),
  /** The words of a comment, or of a mark that has words. */
  text: z.string().nullable(),
  markKind: z.string().nullable(),
  /** Where it sits: on which file of its revision, and which page. */
  anchor: commentAnchorSchema.nullable(),
  state: z.enum(POINT_STATES),
  /** This revision cannot be sent until it is answered here. */
  needsAnswer: z.boolean(),
  answers: z.array(pointAnswerSchema),
  verdicts: z.array(pointVerdictSchema),
  /** The caller's company's unsealed verdict on the open step. */
  draftVerdict: z
    .object({
      verdict: z.enum(POINT_VERDICTS),
      note: z.string().nullable(),
      rowVersion: z.number().int(),
    })
    .nullable(),
});
export type Point = z.infer<typeof pointSchema>;

export const pointsSchema = z.object({
  /** The caller may write answers on this revision now. */
  canAnswer: z.boolean(),
  /** The caller holds the open reviewing step, and may close or reopen answered points. */
  canJudge: z.boolean(),
  /** How many points this revision still has to answer. */
  unanswered: z.number().int(),
  /** As in the layers response: a decision sends it back as `reviewDrafts`. */
  stepDrafts: reviewDraftsSchema.nullable(),
  data: z.array(pointSchema),
});
export type PointsResponse = z.infer<typeof pointsSchema>;

const evidence = {
  fileId: z.uuid().nullable().optional(),
  page: z.number().int().min(1).max(MARKUP_LIMITS.page).nullable().optional(),
};
export const putPointAnswerRequestSchema = z.strictObject({
  response: z.enum(POINT_RESPONSES),
  body: words,
  ...evidence,
});
export type PutPointAnswerRequest = z.infer<typeof putPointAnswerRequestSchema>;

/** One answer for every named point that has none on this revision; the others are left alone. */
export const putPointAnswersRequestSchema = putPointAnswerRequestSchema.extend({
  pointIds: z.array(z.uuid()).min(1).max(POINT_LIMITS.perBulkAnswer),
});
export type PutPointAnswersRequest = z.infer<typeof putPointAnswersRequestSchema>;

export const putPointVerdictRequestSchema = z
  .strictObject({ verdict: z.enum(POINT_VERDICTS), note: words.nullable().optional() })
  .refine((body) => body.verdict === 'close' || Boolean(body.note), {
    path: ['note'],
    error: 'Say why it is reopened.',
  });
export type PutPointVerdictRequest = z.infer<typeof putPointVerdictRequestSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const REVISION = '/v1/projects/{projectId}/submittals/{submittalId}/revisions/{revisionNo}';
const POINT = `${REVISION}/points/{pointId}`;
const tags = ['markup'];
const hidden = problem('Missing, or not shared with the caller’s company');
const forbidden = problem('Not allowed');
const listed = { description: 'The points after the change', schema: pointsSchema };
const written = {
  200: listed,
  400: problem('Invalid request'),
  403: forbidden,
  404: hidden,
  409: problem('Changed since it was read'),
  422: problem('The revision or the point does not allow it, or a text holds an amount'),
  428: problem('`If-Match` is missing'),
};

export const listPointsRoute = defineRoute({
  operationId: 'listReviewPoints',
  method: 'get',
  path: `${REVISION}/points`,
  summary: 'The points of this revision and the ones before it that the caller’s company may see.',
  tags,
  responses: {
    200: { description: 'The points', schema: pointsSchema },
    403: forbidden,
    404: hidden,
  },
});

export const putPointAnswerRoute = defineRoute({
  operationId: 'putReviewPointAnswer',
  method: 'put',
  path: `${POINT}/answer`,
  summary: 'Answer a point on a draft revision. Changing an answer needs `If-Match`.',
  tags,
  responses: written,
});

export const deletePointAnswerRoute = defineRoute({
  operationId: 'deleteReviewPointAnswer',
  method: 'delete',
  path: `${POINT}/answer`,
  summary: 'Remove an answer while the revision is a draft. Needs `If-Match`.',
  tags,
  responses: written,
});

export const putPointAnswersRoute = defineRoute({
  operationId: 'putReviewPointAnswers',
  method: 'put',
  path: `${REVISION}/point-answers`,
  summary: 'Give one answer to every named point that has none on this revision.',
  tags,
  responses: written,
});

export const putPointVerdictRoute = defineRoute({
  operationId: 'putReviewPointVerdict',
  method: 'put',
  path: `${POINT}/verdict`,
  summary: 'Close or reopen an answered point, privately until the decision.',
  tags,
  responses: written,
});

export const deletePointVerdictRoute = defineRoute({
  operationId: 'deleteReviewPointVerdict',
  method: 'delete',
  path: `${POINT}/verdict`,
  summary: 'Take back an unsealed verdict. Needs `If-Match`.',
  tags,
  responses: written,
});
