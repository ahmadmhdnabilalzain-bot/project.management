import { z } from 'zod';
import { COMMENT_LANGUAGES, REVIEW_COMMENT_LIMITS } from '../document-control/markup-api.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

export const HINT_RUN_MODES = ['pre_submission', 'review'] as const;
export type HintRunMode = (typeof HINT_RUN_MODES)[number];
export const HINT_AUDIENCES = ['uploader', 'reviewer'] as const;
export const HINT_RUN_STATUSES = ['queued', 'running', 'completed', 'unavailable'] as const;
export const HINT_UNAVAILABLE_REASONS = [
  'disabled',
  'budget',
  'provider_error',
  'invalid_output',
  'policy',
] as const;
export type HintUnavailableReason = (typeof HINT_UNAVAILABLE_REASONS)[number];
export const HINT_CATEGORIES = [
  'dimension',
  'scale',
  'title_block',
  'revision',
  'cross_sheet_reference',
  'schedule_mismatch',
  'boq_arithmetic',
  'specification_mismatch',
  'code_requirement',
  'other',
] as const;
export type HintCategory = (typeof HINT_CATEGORIES)[number];
export const HINT_CONFIDENCES = ['low', 'medium', 'high'] as const;
export const HINT_STATUSES = ['shown', 'addressed', 'adopted', 'dismissed'] as const;
export type HintStatus = (typeof HINT_STATUSES)[number];
/** What a person says about a hint. `dismissed` is written by dismissing it, never sent. */
export const HINT_VERDICTS = ['useful', 'wrong'] as const;
export const HINT_REASON_CODES = [
  'not_applicable',
  'wrong_reading',
  'wrong_clause',
  'already_handled',
  'unclear',
] as const;
export type HintReasonCode = (typeof HINT_REASON_CODES)[number];

export const hintRunSchema = z.strictObject({
  id: z.uuid(),
  submittalRevisionId: z.uuid(),
  attachmentId: z.uuid(),
  mode: z.enum(HINT_RUN_MODES),
  status: z.enum(HINT_RUN_STATUSES),
  unavailableReason: z.enum(HINT_UNAVAILABLE_REASONS).nullable(),
  hintCount: z.number().int(),
  requestedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type HintRun = z.infer<typeof hintRunSchema>;

export const requestHintRunsSchema = z.strictObject({ mode: z.enum(HINT_RUN_MODES) });
export type RequestHintRuns = z.infer<typeof requestHintRunsSchema>;
export const hintRunListSchema = z.strictObject({ data: z.array(hintRunSchema) });
export type HintRunList = z.infer<typeof hintRunListSchema>;

export const hintClauseSchema = z.strictObject({
  clauseId: z.string(),
  codeId: z.string(),
  edition: z.string(),
  number: z.string(),
  /** Read from the corpus, never from the model. */
  excerpt: z.string(),
});

export const hintSchema = z.strictObject({
  id: z.uuid(),
  runId: z.uuid(),
  attachmentId: z.uuid(),
  audience: z.enum(HINT_AUDIENCES),
  checkId: z.string(),
  category: z.enum(HINT_CATEGORIES),
  message: z.string(),
  sheetRef: z.string().nullable(),
  confidence: z.enum(HINT_CONFIDENCES),
  status: z.enum(HINT_STATUSES),
  /** Send it as `If-Match` when acting on the hint. */
  rowVersion: z.number().int(),
  /** What the caller said about it before, if anything. */
  myVerdict: z.enum(HINT_VERDICTS).nullable(),
  /** Never empty: a hint without its source clause is not shown. */
  clauses: z.array(hintClauseSchema).min(1),
});
export type Hint = z.infer<typeof hintSchema>;

export const listHintsQuerySchema = z.strictObject({
  submittalRevisionId: z.uuid(),
});
export type ListHintsQuery = z.infer<typeof listHintsQuerySchema>;
export const hintListSchema = z.strictObject({ data: z.array(hintSchema) });
export type HintList = z.infer<typeof hintListSchema>;

export const hintFeedbackRequestSchema = z.strictObject({
  verdict: z.enum(HINT_VERDICTS),
  /** From a closed list: a hint is never discussed in free text. */
  reasonCode: z.enum(HINT_REASON_CODES).optional(),
});
export type HintFeedbackRequest = z.infer<typeof hintFeedbackRequestSchema>;

/** The words are the reviewer's to change before they become their own draft comment. */
export const adoptHintRequestSchema = z.strictObject({
  body: z.string().trim().min(1).max(REVIEW_COMMENT_LIMITS.bodyLength),
  lang: z.enum(COMMENT_LANGUAGES),
});
export type AdoptHintRequest = z.infer<typeof adoptHintRequestSchema>;
export const adoptedHintSchema = z.strictObject({
  hint: hintSchema,
  commentId: z.uuid(),
});
export type AdoptedHint = z.infer<typeof adoptedHintSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const requestHintRunsRoute = defineRoute({
  operationId: 'requestHintRuns',
  method: 'post',
  path: '/v1/projects/{projectId}/submittal-revisions/{revisionId}/ai-hint-runs',
  summary: 'Ask for AI hints on the files of a submittal revision',
  tags: ['hints'],
  responses: {
    200: { description: 'The runs, queued or already under way.', schema: hintRunListSchema },
    404: problem('NOT_FOUND: switched off, or nothing of yours there.'),
    422: problem('AI_HINT_SUBJECT_STATE_INVALID, AI_HINT_NO_FILE or AI_HINT_BUDGET_EXHAUSTED.'),
    429: problem('RATE_LIMITED.'),
  },
});

export const getHintRunRoute = defineRoute({
  operationId: 'getHintRun',
  method: 'get',
  path: '/v1/projects/{projectId}/ai-hint-runs/{runId}',
  summary: 'Read one run of the AI hints',
  tags: ['hints'],
  responses: {
    200: { description: 'The run.', schema: hintRunSchema },
    404: problem('NOT_FOUND: switched off, or nothing of yours there.'),
  },
});

export const listHintsRoute = defineRoute({
  operationId: 'listHints',
  method: 'get',
  path: '/v1/projects/{projectId}/ai-hints',
  summary: 'The AI hints of your company on a submittal revision',
  tags: ['hints'],
  responses: {
    200: { description: 'The hints.', schema: hintListSchema },
    404: problem('NOT_FOUND: switched off, or nothing of yours there.'),
  },
});

export const getHintRoute = defineRoute({
  operationId: 'getHint',
  method: 'get',
  path: '/v1/projects/{projectId}/ai-hints/{hintId}',
  summary: 'Read one AI hint',
  tags: ['hints'],
  responses: {
    200: { description: 'The hint.', schema: hintSchema },
    404: problem('NOT_FOUND: switched off, or nothing of yours there.'),
  },
});

const ONE = '/v1/projects/{projectId}/ai-hints/{hintId}';
const hidden = problem('NOT_FOUND: switched off, or nothing of yours there.');
const actionProblems = {
  404: hidden,
  409: problem('STALE_VERSION: the hint changed since it was read.'),
  422: problem('AI_HINT_NOT_ACTIONABLE: the hint is no longer open for this.'),
  428: problem('PRECONDITION_REQUIRED: `If-Match` is missing.'),
};

export const dismissHintRoute = defineRoute({
  operationId: 'dismissHint',
  method: 'post',
  path: `${ONE}/dismiss`,
  summary: 'Set an AI hint aside. Needs `If-Match`. Only your own company ever learns of it',
  tags: ['hints'],
  responses: { 200: { description: 'The hint.', schema: hintSchema }, ...actionProblems },
});

export const addressHintRoute = defineRoute({
  operationId: 'addressHint',
  method: 'post',
  path: `${ONE}/address`,
  summary: 'Mark an AI hint on your own files as dealt with. Needs `If-Match`',
  tags: ['hints'],
  responses: { 200: { description: 'The hint.', schema: hintSchema }, ...actionProblems },
});

export const adoptHintRoute = defineRoute({
  operationId: 'adoptHint',
  method: 'post',
  path: `${ONE}/adopt`,
  summary: 'Start a draft review comment from an AI hint. Needs `If-Match` and `Idempotency-Key`',
  tags: ['hints'],
  responses: {
    201: { description: 'The hint and the new draft comment.', schema: adoptedHintSchema },
    ...actionProblems,
    403: problem('REVIEW_NOT_YOURS: you have no open review step on this revision.'),
  },
});

export const giveHintFeedbackRoute = defineRoute({
  operationId: 'giveHintFeedback',
  method: 'post',
  path: `${ONE}/feedback`,
  summary: 'Say whether an AI hint was useful. The latest answer of a person counts',
  tags: ['hints'],
  responses: { 200: { description: 'The hint.', schema: hintSchema }, 404: hidden },
});

export const HINT_RUN_ROUTES = [
  dismissHintRoute,
  addressHintRoute,
  adoptHintRoute,
  giveHintFeedbackRoute,
  requestHintRunsRoute,
  getHintRunRoute,
  listHintsRoute,
  getHintRoute,
] as const;
