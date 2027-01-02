import { defineRoute, stageEvidenceSchema, stageSchema } from '@pm/contracts';
import { z } from 'zod';

// Kept beside the module, like the numbering contract, until the module contracts move into
// `@pm/contracts`.

// The read and the move live in `@pm/contracts`, because the web app shows and makes them.
export {
  getStageRoute,
  openStageRequestSchema,
  openStageRoute,
  stageSchema,
  stageViewSchema,
} from '@pm/contracts';
export type { OpenStageRequest, StageResponse, StageView } from '@pm/contracts';

export const stageProjectParamSchema = z.uuid();

export const earlyWorksRequestSchema = z.strictObject({ evidence: stageEvidenceSchema });
export type EarlyWorksRequest = z.infer<typeof earlyWorksRequestSchema>;

const BASE = '/v1/projects/{projectId}/stage';
const tags = ['project stage'];

export const markEarlyWorksRoute = defineRoute({
  operationId: 'markProjectEarlyWorks',
  method: 'post',
  path: `${BASE}/early-works`,
  summary: 'Record that enabling works have started; a second mark changes nothing',
  tags,
  idempotency: 'required',
  responses: { 200: { description: 'The stage and the mark.', schema: stageSchema } },
});
