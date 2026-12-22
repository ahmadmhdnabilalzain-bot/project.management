import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import type { ResponseContract, RouteContract } from '../route-contract.js';
import {
  WORKFLOW_DECISION_OUTCOMES,
  WORKFLOW_STEP_OUTCOMES,
  WORKFLOW_STEP_STATUSES,
} from './vocabulary.js';

export const DECISION_COMMENT_MAX_LENGTH = 4000;

/** The reason a person writes with a decision: trimmed, not blank, and storable as text. */
export const decisionCommentSchema = z
  .string()
  .trim()
  .min(1)
  .max(DECISION_COMMENT_MAX_LENGTH)
  .refine((value) => !value.includes('\u0000'), 'A NUL character is not allowed.');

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
 * A decision on one step. Strict: a field the engine cannot store yet (`formData`) is refused,
 * never silently dropped.
 */
export const stepDecisionRequestSchema = z.strictObject({
  outcome: z.enum(WORKFLOW_DECISION_OUTCOMES),
  comment: decisionCommentSchema.optional(),
  signatureEventId: z.uuid().optional(),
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
    409: problemResponse('The step changed, or the same key is in progress.'),
    422: problemResponse('A rule refuses the decision, or the key was reused.'),
    428: problemResponse('If-Match is missing.'),
    503: problemResponse('The workflow engine is not fully connected on this installation.'),
  },
} as const satisfies RouteContract;

export const WORKFLOW_ROUTES: readonly RouteContract[] = [decideWorkflowStepRoute];
