import { z } from 'zod';
import {
  assistantSettingsSchema,
  updateAssistantSettingsRequestSchema,
} from '../assistant/settings.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';

/**
 * The switches of the AI hints. The installation's are the same fields as the assistant's, kept
 * for the hints; a project also has to confirm that its guests' terms allow the sending.
 */
export const hintSettingsSchema = assistantSettingsSchema;
export const updateHintSettingsRequestSchema = updateAssistantSettingsRequestSchema;

export const hintProjectSettingsSchema = z.object({
  projectId: z.uuid(),
  enabled: z.boolean(),
  /** Companies invited to the project were told that their documents may be sent. */
  guestTermsConfirmed: z.boolean(),
  rowVersion: z.int().min(1),
});
export type HintProjectSettingsResponse = z.infer<typeof hintProjectSettingsSchema>;

export const updateHintProjectSettingsRequestSchema = z.strictObject({
  enabled: z.boolean(),
  /**
   * Left out, a confirmation is kept when the switch is turned off and on again. `false`
   * withdraws it, which the switch allows only while it is turned off.
   */
  guestTermsConfirmed: z.boolean().optional(),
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

export const getHintSettingsRoute = defineRoute({
  operationId: 'getHintSettings',
  method: 'get',
  path: '/v1/ai-settings/hints',
  summary: 'The settings of the AI hints of the installation',
  tags: ['hints'],
  responses: {
    200: { description: 'The settings.', schema: hintSettingsSchema },
  },
});

export const putHintSettingsRoute = defineRoute({
  operationId: 'putHintSettings',
  method: 'put',
  path: '/v1/ai-settings/hints',
  summary: 'Change the settings of the AI hints of the installation',
  tags: ['hints'],
  responses: {
    200: { description: 'The settings after the change.', schema: hintSettingsSchema },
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
  path: '/v1/projects/{projectId}/ai-settings/hints',
  summary: 'Whether the AI hints are on for a project',
  tags: ['hints'],
  responses: {
    200: { description: 'The project switch.', schema: hintProjectSettingsSchema },
    404: problem('NOT_FOUND: no such project.'),
  },
});

export const putHintProjectSettingsRoute = defineRoute({
  operationId: 'putHintProjectSettings',
  method: 'put',
  path: '/v1/projects/{projectId}/ai-settings/hints',
  summary: 'Turn the AI hints on or off for a project',
  tags: ['hints'],
  responses: {
    200: { description: 'The switch after the change.', schema: hintProjectSettingsSchema },
    404: problem('NOT_FOUND: no such project.'),
    409: STALE,
    422: problem('AI_GUEST_TERMS_MISSING.'),
    428: NO_IF_MATCH,
  },
});

export const HINT_SETTINGS_ROUTES = [
  getHintSettingsRoute,
  putHintSettingsRoute,
  getHintProjectSettingsRoute,
  putHintProjectSettingsRoute,
] as const;
