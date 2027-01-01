import { z } from 'zod';
import { assistantSettingsSchema } from '../assistant/settings.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';

/**
 * The switches of the hints (design `docs/design/ai-review-hints.md` §5.2). The installation's
 * switch has the same shape as the assistant's: statement, budget and class of data.
 */
export const HINTS_STATEMENT_VERSION = '2027-01';
export const HINTS_PROCESSING_LOCATION = 'outside the UAE';

/**
 * A project is on only when somebody has confirmed that its guest terms say submitted documents
 * may be sent for hints: guests upload under the host's decision.
 */
export const hintProjectSettingsSchema = z.object({
  projectId: z.uuid(),
  enabled: z.boolean(),
  guestTermsConfirmed: z.boolean(),
  rowVersion: z.int().min(1),
});
export type HintProjectSettingsResponse = z.infer<typeof hintProjectSettingsSchema>;

export const updateHintProjectSettingsRequestSchema = z.strictObject({
  enabled: z.boolean(),
  guestTermsConfirmed: z.boolean(),
});
export type UpdateHintProjectSettingsRequest = z.infer<
  typeof updateHintProjectSettingsRequestSchema
>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const STALE = problem('STALE_VERSION: If-Match is no longer current.');
const NO_IF_MATCH = problem('PRECONDITION_REQUIRED: no If-Match header.');
const NO_PROJECT = problem('No such project for this caller.');
const tags = ['hints'];
const installation = '/v1/ai-settings/hints';
const project = '/v1/projects/{projectId}/ai-settings/hints';

export const getHintSettingsRoute = defineRoute({
  operationId: 'getHintSettings',
  method: 'get',
  path: installation,
  summary: 'The hint settings of the installation',
  tags,
  responses: { 200: { description: 'The settings.', schema: assistantSettingsSchema } },
});

export const putHintSettingsRoute = defineRoute({
  operationId: 'putHintSettings',
  method: 'put',
  path: installation,
  summary: 'Change the hint settings of the installation',
  tags,
  responses: {
    200: { description: 'The settings after the change.', schema: assistantSettingsSchema },
    409: STALE,
    422: problem(
      'AI_BUDGET_REQUIRED, AI_CLASS_NOT_ALLOWED, AI_STATEMENT_NOT_ACCEPTED or AI_GOVERNMENT_APPROVAL_REQUIRED.',
    ),
    428: NO_IF_MATCH,
  },
});

export const getHintProjectSettingsRoute = defineRoute({
  operationId: 'getHintProjectSettings',
  method: 'get',
  path: project,
  summary: 'The hint switch of a project',
  tags,
  responses: {
    200: { description: 'The switch.', schema: hintProjectSettingsSchema },
    404: NO_PROJECT,
  },
});

export const putHintProjectSettingsRoute = defineRoute({
  operationId: 'putHintProjectSettings',
  method: 'put',
  path: project,
  summary: 'Switch hints on or off for a project, with the guest terms confirmation',
  tags,
  responses: {
    200: { description: 'The switch after the change.', schema: hintProjectSettingsSchema },
    404: NO_PROJECT,
    409: STALE,
    422: problem('AI_GUEST_TERMS_MISSING or AI_GOVERNMENT_APPROVAL_REQUIRED.'),
    428: NO_IF_MATCH,
  },
});
