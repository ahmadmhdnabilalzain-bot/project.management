import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import type { ResponseContract, RouteContract } from '../route-contract.js';
import {
  WORKFLOW_DECISION_OUTCOMES,
  WORKFLOW_STEP_OUTCOMES,
  WORKFLOW_STEP_STATUSES,
} from './vocabulary.js';

/**
 * A decision on one step. Strict: a field the engine cannot store yet (`comment`, `formData`) is
 * refused, never silently dropped.
 */
export const stepDecisionRequestSchema = z.strictObject({
  outcome: z.enum(WORKFLOW_DECISION_OUTCOMES),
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
