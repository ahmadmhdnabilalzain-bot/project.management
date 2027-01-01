import { z } from 'zod';
import { typedLine } from '../typed-line.js';
import { moneyFreeText } from '../money-guard/zod.js';
import { reviewDraftsSchema } from '../workflow/decision.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';
import { MARKUP_LIMITS, MARKUP_UNIT, markupDocumentSchema } from './markup.js';

/**
 * Markup layers and review comments on a submittal revision (docs/design/markup-and-stamps.md
 * section 2). Who sees what:
 * - a draft is read by the company that wrote it and by nobody else;
 * - a decision seals the drafts of its step; a sealed layer or comment never changes;
 * - a sealed one is read by its own company at once, by a later reviewer once its step opens, and
 *   by the others when the round has ended; what a contractor's internal check wrote, never.
 * No answer says that something is hidden: there is no count of what was left out.
 */

/** One token per reviewer; the screen gives each its colour. */
export const MARKUP_COLOURS = [
  'markup-1',
  'markup-2',
  'markup-3',
  'markup-4',
  'markup-5',
  'markup-6',
] as const;
export type MarkupColour = (typeof MARKUP_COLOURS)[number];

export const MARKUP_STATES = ['draft', 'sealed'] as const;
export type MarkupState = (typeof MARKUP_STATES)[number];

export const REVIEW_COMMENT_LIMITS = { bodyLength: 2_000, perStepAndAuthor: 200 } as const;

export const markupLayerSchema = z.object({
  layerId: z.uuid(),
  /** The review step it was drawn in. */
  stepId: z.uuid(),
  stepKey: z.string(),
  state: z.enum(MARKUP_STATES),
  /** The caller wrote it. */
  mine: z.boolean(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  colour: z.enum(MARKUP_COLOURS),
  /**
   * The row version of a draft of the open step, the `If-Match` of its save or deletion; null once
   * sealed, and on a draft whose step was cancelled.
   */
  rowVersion: z.number().int().nullable(),
  /** When a draft was last saved, or when the layer was sealed. */
  savedAt: z.iso.datetime(),
  document: markupDocumentSchema,
});
export type MarkupLayer = z.infer<typeof markupLayerSchema>;

export const markupLayersSchema = z.object({
  fileId: z.uuid(),
  /**
   * The canonical copy: the file to draw on. Coordinates are fractions of its pages. Null while
   * the copy is not made (or the file is not a PDF); nothing can then be drawn.
   */
  canvasFileId: z.uuid().nullable(),
  /** The caller may save its own layer now. */
  editable: z.boolean(),
  /**
   * The caller's own draft in the open step, or null when it has none. The same value appears in
   * `data` with `mine: true`.
   */
  myDraftLayerId: z.uuid().nullable(),
  /**
   * Every unfinished draft of the caller's company on the open step, over all files; a decision
   * sends it back as `reviewDrafts`. Null for a caller who cannot write on an open step.
   */
  stepDrafts: reviewDraftsSchema.nullable(),
  data: z.array(markupLayerSchema),
});
export type MarkupLayersResponse = z.infer<typeof markupLayersSchema>;

/** The body of `PUT layers/me`: the whole layer. `annotations: []` clears it. */
export const putMarkupLayerRequestSchema = markupDocumentSchema;

const commentBody = visibleTextSchema(REVIEW_COMMENT_LIMITS.bodyLength);

export const DEVIATION_SEVERITIES = ['minor', 'major', 'critical'] as const;
export type DeviationSeverity = (typeof DEVIATION_SEVERITIES)[number];

/** A reviewer's flag that the submission departs from the specification (design 02 §2.13.2). */
export const deviationFlagSchema = z.strictObject({
  severity: z.enum(DEVIATION_SEVERITIES),
  specSectionRef: moneyFreeText(typedLine(60)).optional(),
});
export type DeviationFlag = z.infer<typeof deviationFlagSchema>;

const coordinate = z.number().int().min(0).max(MARKUP_UNIT);

/** A point on a page of the canonical copy of a file of the revision. */
export const commentAnchorSchema = z.strictObject({
  fileId: z.uuid(),
  page: z.number().int().min(1).max(MARKUP_LIMITS.page),
  x: coordinate,
  y: coordinate,
});
export type CommentAnchor = z.infer<typeof commentAnchorSchema>;

export const COMMENT_LANGUAGES = ['en', 'ar'] as const;

export const reviewCommentSchema = z.object({
  commentId: z.uuid(),
  stepId: z.uuid(),
  stepKey: z.string(),
  state: z.enum(MARKUP_STATES),
  mine: z.boolean(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  body: z.string(),
  lang: z.enum(COMMENT_LANGUAGES),
  anchor: commentAnchorSchema.nullable(),
  /** Null in a draft that leaves it to the code: true for B and C when sealed. */
  requiresAction: z.boolean().nullable(),
  /** Null unless the reviewer flagged a departure from the specification. */
  deviation: deviationFlagSchema.nullable(),
  /**
   * `If-Match` of the change and delete routes; null once sealed, and on a draft whose step was
   * cancelled.
   */
  rowVersion: z.number().int().nullable(),
  createdAt: z.iso.datetime(),
});
export type ReviewComment = z.infer<typeof reviewCommentSchema>;

export const reviewCommentsSchema = z.object({
  /** The caller may add a comment now, and change or delete the drafts that are `mine`. */
  editable: z.boolean(),
  /** As in the layers response. */
  stepDrafts: reviewDraftsSchema.nullable(),
  data: z.array(reviewCommentSchema),
});
export type ReviewCommentsResponse = z.infer<typeof reviewCommentsSchema>;

export const createReviewCommentRequestSchema = z.strictObject({
  body: commentBody,
  lang: z.enum(COMMENT_LANGUAGES),
  anchor: commentAnchorSchema.nullable().optional(),
  requiresAction: z.boolean().nullable().optional(),
  deviation: deviationFlagSchema.nullable().optional(),
});
export type CreateReviewCommentRequest = z.infer<typeof createReviewCommentRequestSchema>;

export const updateReviewCommentRequestSchema = z
  .strictObject({
    body: commentBody.optional(),
    lang: z.enum(COMMENT_LANGUAGES).optional(),
    anchor: commentAnchorSchema.nullable().optional(),
    requiresAction: z.boolean().nullable().optional(),
    deviation: deviationFlagSchema.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { error: 'Send at least one field.' });
export type UpdateReviewCommentRequest = z.infer<typeof updateReviewCommentRequestSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const REVISION = '/v1/projects/{projectId}/submittals/{submittalId}/revisions/{revisionNo}';
const LAYERS = `${REVISION}/files/{fileId}/layers`;
const COMMENTS = `${REVISION}/comments`;
const tags = ['markup'];
const forbidden = problem('Not allowed: the caller does not hold the open step of this revision');
const hidden = problem('Missing, or not shared with the caller’s company');

export const listMarkupLayersRoute = defineRoute({
  operationId: 'listMarkupLayers',
  method: 'get',
  path: LAYERS,
  summary: 'The layers of one file that the caller’s company may see.',
  tags,
  responses: {
    200: { description: 'The layers', schema: markupLayersSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const putMarkupLayerRoute = defineRoute({
  operationId: 'putMarkupLayer',
  method: 'put',
  path: `${LAYERS}/me`,
  summary:
    'Save the caller’s own layer of the open step. The first save has no `If-Match`; later saves need it.',
  tags,
  responses: {
    200: { description: 'The layer; the `ETag` is its row version', schema: markupLayerSchema },
    400: problem('Invalid request'),
    403: forbidden,
    404: hidden,
    409: problem('Saved by someone else, for example in another tab'),
    422: problem('The file cannot be marked up, or a text holds an amount'),
    428: problem('A draft exists and `If-Match` is missing'),
  },
});

export const listReviewCommentsRoute = defineRoute({
  operationId: 'listReviewComments',
  method: 'get',
  path: COMMENTS,
  summary: 'The review comments of a revision that the caller’s company may see, oldest first.',
  tags,
  responses: {
    200: { description: 'The comments', schema: reviewCommentsSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const createReviewCommentRoute = defineRoute({
  operationId: 'createReviewComment',
  method: 'post',
  path: COMMENTS,
  summary: 'Write a draft comment on the open step. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The draft comment', schema: reviewCommentSchema },
    400: problem('Invalid request or missing key'),
    403: forbidden,
    404: hidden,
    422: problem('The anchor does not fit, there are too many, or the text holds an amount'),
  },
});

export const updateReviewCommentRoute = defineRoute({
  operationId: 'updateReviewComment',
  method: 'patch',
  path: `${COMMENTS}/{commentId}`,
  summary: 'Change one’s own draft comment. Needs `If-Match`.',
  tags,
  responses: {
    200: { description: 'The draft comment', schema: reviewCommentSchema },
    400: problem('Invalid request'),
    403: forbidden,
    404: hidden,
    409: problem('Changed since it was read'),
    422: problem('The anchor does not fit, or the text holds an amount'),
    428: problem('`If-Match` is missing'),
  },
});

export const deleteReviewCommentRoute = defineRoute({
  operationId: 'deleteReviewComment',
  method: 'delete',
  path: `${COMMENTS}/{commentId}`,
  summary:
    'Delete a draft comment of the open step, one’s own or a colleague’s of the company. Needs `If-Match`.',
  tags,
  responses: {
    200: { description: 'Deleted', schema: z.object({ commentId: z.uuid() }) },
    403: forbidden,
    404: hidden,
    409: problem('Changed since it was read'),
    428: problem('`If-Match` is missing'),
  },
});

export const deleteMarkupLayerRoute = defineRoute({
  operationId: 'deleteMarkupLayer',
  method: 'delete',
  path: `${LAYERS}/{layerId}`,
  summary:
    'Delete a draft layer of the open step, one’s own or a colleague’s of the company. Needs `If-Match`.',
  tags,
  responses: {
    200: { description: 'Deleted', schema: z.object({ layerId: z.uuid() }) },
    403: forbidden,
    404: hidden,
    409: problem('Changed since it was read'),
    428: problem('`If-Match` is missing'),
  },
});
