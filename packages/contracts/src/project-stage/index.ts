import { z } from 'zod';
import { defineRoute } from '../route-contract.js';

// The read of a project's stage, which the web app shows. The commands that change a stage stay
// beside their module in the API.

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
