import {
  defineRoute,
  moneyFreeText,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
  stageSchema,
} from '@pm/contracts';
import { PROJECT_STAGES } from '@pm/policy';
import { z } from 'zod';

// Kept beside the module, like the numbering contract, until the module contracts move into
// `@pm/contracts`.

// The read lives in `@pm/contracts`, because the web app shows the stage.
export { getStageRoute, stageSchema, stageViewSchema } from '@pm/contracts';
export type { StageResponse, StageView } from '@pm/contracts';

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

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const BASE = '/v1/projects/{projectId}/stage';
const tags = ['project stage'];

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
