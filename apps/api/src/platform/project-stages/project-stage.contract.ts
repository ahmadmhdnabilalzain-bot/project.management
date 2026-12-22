import {
  defineRoute,
  moneyFreeText,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { PROJECT_STAGES } from '@pm/policy';
import { z } from 'zod';

// Kept beside the module, like the numbering contract, until the module contracts move into
// `@pm/contracts`.

export const stageProjectParamSchema = z.uuid();

/** The record that justifies the change, for example a signed enabling-works contract. */
const evidenceSchema = z.strictObject({
  kind: z.string().regex(/^[a-z][a-z_]{1,39}$/),
  id: z.uuid(),
});

export const openStageRequestSchema = z.strictObject({
  /** The stage the project is really at. Nothing opens at `appointment`: it is there already. */
  stage: z.enum(PROJECT_STAGES).exclude(['appointment']),
  reason: moneyFreeText(z.string().trim().min(1).max(500)),
  evidence: evidenceSchema,
});
export type OpenStageRequest = z.infer<typeof openStageRequestSchema>;

export const earlyWorksRequestSchema = z.strictObject({ evidence: evidenceSchema });
export type EarlyWorksRequest = z.infer<typeof earlyWorksRequestSchema>;

export const stageSchema = z.object({
  stage: z.enum(PROJECT_STAGES),
  earlyWorks: z.boolean(),
});
export type StageResponse = z.infer<typeof stageSchema>;

/** The stage, and which of the commands would change something if this caller sent it now. */
export const stageViewSchema = stageSchema.extend({
  mayOpen: z.boolean(),
  mayMarkEarlyWorks: z.boolean(),
});
export type StageView = z.infer<typeof stageViewSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const BASE = '/v1/projects/{projectId}/stage';
const tags = ['project stage'];

export const getStageRoute = defineRoute({
  operationId: 'getProjectStage',
  method: 'get',
  path: BASE,
  summary: 'The stage the project is at, and what the caller may do about it now',
  tags,
  responses: { 200: { description: 'The stage.', schema: stageViewSchema } },
});

export const openStageRoute = defineRoute({
  operationId: 'openProjectStage',
  method: 'post',
  path: `${BASE}/open`,
  summary: 'Move a project that joins late to its stage, once, as its first change',
  tags,
  idempotency: 'required',
  responses: {
    200: { description: 'The new stage.', schema: stageSchema },
    422: problem('STAGE_TRANSITION_BLOCKED: the project can no longer be opened to that stage.'),
  },
});

export const markEarlyWorksRoute = defineRoute({
  operationId: 'markProjectEarlyWorks',
  method: 'post',
  path: `${BASE}/early-works`,
  summary: 'Record that enabling works have started; a second mark changes nothing',
  tags,
  idempotency: 'required',
  responses: { 200: { description: 'The stage and the mark.', schema: stageSchema } },
});
