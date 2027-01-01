import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import type { ResponseContract, RouteContract } from '../route-contract.js';
import {
  WORKFLOW_DECISION_OUTCOMES,
  WORKFLOW_STEP_OUTCOMES,
  WORKFLOW_STEP_STATUSES,
} from './vocabulary.js';
import { visibleTextSchema } from '../visible-text.js';
import { decisionSignatureSchema } from '../signatures/decision-signature.js';

export const DECISION_COMMENT_MAX_LENGTH = 4000;

/**
 * The reason a person writes with a decision, in the one form that is stored and hashed. The stored
 * row can never be corrected, so something must show.
 */
export const decisionCommentSchema = visibleTextSchema(DECISION_COMMENT_MAX_LENGTH);

/** The outcomes that may not be recorded without a comment. */
export const COMMENT_REQUIRED_OUTCOMES: readonly (typeof WORKFLOW_DECISION_OUTCOMES)[number][] = [
  'approved_with_comments',
  'revise_and_resubmit',
  'rejected',
];

/**
 * A decision as a module shows it in its own record response, after its own read check.
 * `comment` is free text: it never goes in a log, an event or an audit payload.
 */
export const workflowDecisionSchema = z.object({
  stepId: z.uuid(),
  stepKey: z.string(),
  cycle: z.int().positive(),
  outcome: z.enum(WORKFLOW_STEP_OUTCOMES),
  /** Null only for the system's `deemed_accepted`. */
  actorUserId: z.uuid().nullable(),
  organisationId: z.uuid().nullable(),
  decidedAt: z.iso.datetime(),
  hasComment: z.boolean(),
  comment: z.string().nullable(),
});
export type WorkflowDecision = z.infer<typeof workflowDecisionSchema>;

/**
 * The unfinished markup of the deciding company as its dialog showed it. A decision seals those
 * drafts, so it is refused (409 `REVIEW_DRAFTS_CHANGED`) when they are no longer the same, and
 * nobody's marks are sealed unseen. The values come from the markup read routes.
 */
export const reviewDraftsSchema = z.strictObject({
  marks: z.int().min(0),
  comments: z.int().min(0),
  /** SHA-256 over the ids and versions of the drafts. */
  digest: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ReviewDrafts = z.infer<typeof reviewDraftsSchema>;

/**
 * A decision on one step. Strict: a field the engine cannot store yet (`formData`) is refused,
 * never silently dropped.
 */
export const stepDecisionRequestSchema = z.strictObject({
  outcome: z.enum(WORKFLOW_DECISION_OUTCOMES),
  comment: decisionCommentSchema.optional(),
  signature: decisionSignatureSchema.optional(),
  /**
   * The date, in the UAE, by which what is sent back has to come again. Only for a step of a
   * record that keeps one; it must be after today.
   */
  resubmissionDueOn: z.iso.date().optional(),
  reviewDrafts: reviewDraftsSchema.optional(),
});
export type StepDecisionBody = z.infer<typeof stepDecisionRequestSchema>;

export const stepDecisionParamSchema = z.uuid();

export const stepDecisionResponseSchema = z.object({
  id: z.uuid(),
  key: z.string(),
  status: z.enum(WORKFLOW_STEP_STATUSES),
  outcome: z.enum(WORKFLOW_STEP_OUTCOMES).nullable(),
  decidedAt: z.iso.datetime().nullable(),
  rowVersion: z.int().positive(),
});
export type StepDecisionResponse = z.infer<typeof stepDecisionResponseSchema>;

const problemResponse = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const decideWorkflowStepRoute = {
  operationId: 'decideWorkflowStep',
  method: 'post',
  path: '/v1/projects/{projectId}/workflow/steps/{stepId}/decisions',
  summary: 'Record a decision on an open workflow step (If-Match and Idempotency-Key required)',
  tags: ['workflow'],
  responses: {
    200: { description: 'The step as decided.', schema: stepDecisionResponseSchema },
    400: problemResponse('The path, a header or the body is not valid.'),
    401: problemResponse('No authenticated caller.'),
    403: problemResponse('The caller may see the step but not decide it.'),
    404: problemResponse('No such step, or not one the caller may see.'),
    409: problemResponse('The step or the review drafts changed, or the same key is in progress.'),
    422: problemResponse('A rule refuses the decision, or the key was reused.'),
    428: problemResponse('If-Match is missing.'),
    503: problemResponse('The workflow engine is not fully connected on this installation.'),
  },
} as const satisfies RouteContract;

/** Why a step is resolved again. Nobody is named: the step goes to whoever holds its role now. */
export const stepReassignRequestSchema = z.strictObject({ reason: decisionCommentSchema });
export type StepReassignBody = z.infer<typeof stepReassignRequestSchema>;

export const reassignWorkflowStepRoute = {
  operationId: 'reassignWorkflowStep',
  method: 'post',
  path: '/v1/projects/{projectId}/workflow/steps/{stepId}/reassign',
  summary: 'Resolve the role of a workflow step again (If-Match and Idempotency-Key required)',
  tags: ['workflow'],
  responses: {
    200: { description: 'The step as reassigned.', schema: stepDecisionResponseSchema },
    400: problemResponse('The path, a header or the body is not valid.'),
    401: problemResponse('No authenticated caller.'),
    403: problemResponse('The caller may see the step but not reassign it.'),
    404: problemResponse('No such step, or not one the caller may see.'),
    409: problemResponse('The step changed, is not open, or the same key is in progress.'),
    422: problemResponse('A rule refuses the reassignment, or the key was reused.'),
    428: problemResponse('If-Match is missing.'),
    503: problemResponse('The workflow engine is not fully connected on this installation.'),
  },
} as const satisfies RouteContract;

/** A later due date for the open step, and why. Only for a record whose module allows it. */
export const stepRedateRequestSchema = z.strictObject({
  dueOn: z.iso.date(),
  reason: decisionCommentSchema,
});
export type StepRedateBody = z.infer<typeof stepRedateRequestSchema>;

export const redateWorkflowStepRoute = {
  operationId: 'redateWorkflowStep',
  method: 'post',
  path: '/v1/projects/{projectId}/workflow/steps/{stepId}/redate',
  summary: 'Move the due date of an open step later (If-Match and Idempotency-Key required)',
  tags: ['workflow'],
  responses: {
    200: { description: 'The step as re-dated.', schema: stepDecisionResponseSchema },
    400: problemResponse('The path, a header or the body is not valid.'),
    401: problemResponse('No authenticated caller.'),
    403: problemResponse('The caller may see the step but not move its date.'),
    404: problemResponse('No such step, or not one the caller may see.'),
    409: problemResponse('The step changed, is not open, or the same key is in progress.'),
    422: problemResponse('A rule refuses the date, or the key was reused.'),
    428: problemResponse('If-Match is missing.'),
    503: problemResponse('The workflow engine is not fully connected on this installation.'),
  },
} as const satisfies RouteContract;

export const WORKFLOW_ROUTES: readonly RouteContract[] = [
  redateWorkflowStepRoute,
  decideWorkflowStepRoute,
  reassignWorkflowStepRoute,
];
