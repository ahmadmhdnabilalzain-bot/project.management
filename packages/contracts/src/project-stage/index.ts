import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { moneyFreeText } from '../money-guard/zod.js';

// A project's stage: the read, and the move a person makes, which the web app offers. The mark of
// early works has no screen yet and stays beside its module in the API.

/** The stages of `PROJECT_STAGES` of `@pm/policy`; a test holds the two lists equal. */
export const PROJECT_STAGE_VALUES = [
  'appointment',
  'design',
  'tender',
  'award',
  'construction',
  'handover',
] as const;

export const stageSchema = z.object({
  stage: z.enum(PROJECT_STAGE_VALUES),
  earlyWorks: z.boolean(),
});
export type StageResponse = z.infer<typeof stageSchema>;

/** The stage, and which of the commands would change something if this caller sent it now. */
export const stageViewSchema = stageSchema.extend({
  mayOpen: z.boolean(),
  mayMarkEarlyWorks: z.boolean(),
  /** Whether the stage takes a new submittal: the screens offer none when it does not. */
  submissionsOpen: z.boolean(),
});
export type StageView = z.infer<typeof stageViewSchema>;

export const getStageRoute = defineRoute({
  operationId: 'getProjectStage',
  method: 'get',
  path: '/v1/projects/{projectId}/stage',
  summary: 'The stage the project is at, and what the caller may do about it now',
  tags: ['project stage'],
  responses: { 200: { description: 'The stage.', schema: stageViewSchema } },
});

/** The longest reason the column holds. */
export const STAGE_REASON_MAX_LENGTH = 500;

/** The record that justifies the change, for example a signed enabling-works contract. */
export const stageEvidenceSchema = z.strictObject({
  kind: z.string().regex(/^[a-z][a-z_]{1,39}$/),
  id: z.uuid(),
});

export const openStageRequestSchema = z.strictObject({
  /** The stage the project is really at. Nothing opens at `appointment`: it is there already. */
  stage: z.enum(PROJECT_STAGE_VALUES).exclude(['appointment']),
  reason: moneyFreeText(z.string().trim().min(1).max(STAGE_REASON_MAX_LENGTH)),
  evidence: stageEvidenceSchema,
});
export type OpenStageRequest = z.infer<typeof openStageRequestSchema>;

export const openStageRoute = defineRoute({
  operationId: 'openProjectStage',
  method: 'post',
  path: '/v1/projects/{projectId}/stage/open',
  summary: 'Move a project that joins late to its stage, once, as its first change',
  tags: ['project stage'],
  idempotency: 'required',
  responses: {
    200: { description: 'The new stage.', schema: stageSchema },
    422: {
      description: 'STAGE_TRANSITION_BLOCKED: the project can no longer be opened to that stage.',
      schema: problemDetailsSchema,
      contentType: PROBLEM_CONTENT_TYPE,
    },
  },
});
