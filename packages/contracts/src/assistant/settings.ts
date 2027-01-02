import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import { AI_ALLOWED_CLASSES, AI_REFUSED_CLASSES, ASSISTANT_LIMITS } from './limits.js';

/** The AI settings of the installation and of one project (design §2.2 and §6.2). */
export const assistantSettingsSchema = z.object({
  enabled: z.boolean(),
  maxClass: z.enum(AI_ALLOWED_CLASSES),
  retentionDays: z.int(),
  monthlyBudgetMicroUsd: z.int(),
  /** The statement version the tenant accepted last, if any. */
  acceptedStatementVersion: z.string().nullable(),
  /** The version that has to be accepted for the assistant to run. */
  statementVersion: z.string(),
  processingLocation: z.string(),
  /** A government client's installation: the assistant cannot be switched on. */
  governmentLocked: z.boolean(),
  rowVersion: z.int().min(1),
});
export type AssistantSettingsResponse = z.infer<typeof assistantSettingsSchema>;

export const updateAssistantSettingsRequestSchema = z
  .strictObject({
    enabled: z.boolean(),
    // S3 and S4 pass the shape so that they are refused with their own code.
    maxClass: z.enum([...AI_ALLOWED_CLASSES, ...AI_REFUSED_CLASSES]),
    retentionDays: z.int().min(0).max(ASSISTANT_LIMITS.maxRetentionDays),
    monthlyBudgetMicroUsd: z.int().min(0).max(ASSISTANT_LIMITS.maxMonthlyBudgetMicroUsd),
    acceptStatementVersion: z.string().min(1).max(32),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'at least one setting is required');
export type UpdateAssistantSettingsRequest = z.infer<typeof updateAssistantSettingsRequestSchema>;

export const assistantProjectSettingsSchema = z.object({
  projectId: z.uuid(),
  enabled: z.boolean(),
  rowVersion: z.int().min(1),
});
export type AssistantProjectSettingsResponse = z.infer<typeof assistantProjectSettingsSchema>;

export const updateAssistantProjectSettingsRequestSchema = z.strictObject({
  enabled: z.boolean(),
});
export type UpdateAssistantProjectSettingsRequest = z.infer<
  typeof updateAssistantProjectSettingsRequestSchema
>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const STALE = problem('STALE_VERSION: If-Match is no longer current.');
const NO_IF_MATCH = problem('PRECONDITION_REQUIRED: no If-Match header.');

export const getAssistantSettingsRoute = defineRoute({
  operationId: 'getAssistantSettings',
  method: 'get',
  path: '/v1/ai-settings/assistant',
  summary: 'The assistant settings of the installation',
  tags: ['assistant'],
  responses: {
    200: { description: 'The settings.', schema: assistantSettingsSchema },
  },
});

export const putAssistantSettingsRoute = defineRoute({
  operationId: 'putAssistantSettings',
  method: 'put',
  path: '/v1/ai-settings/assistant',
  summary: 'Change the assistant settings of the installation',
  tags: ['assistant'],
  responses: {
    200: { description: 'The settings after the change.', schema: assistantSettingsSchema },
    409: STALE,
    422: problem(
      'AI_BUDGET_REQUIRED, AI_CLASS_NOT_ALLOWED, AI_STATEMENT_NOT_ACCEPTED or AI_GOVERNMENT_APPROVAL_REQUIRED.',
    ),
    428: NO_IF_MATCH,
  },
});

export const getAssistantProjectSettingsRoute = defineRoute({
  operationId: 'getAssistantProjectSettings',
  method: 'get',
  path: '/v1/projects/{projectId}/ai-settings/assistant',
  summary: 'The assistant switch of a project',
  tags: ['assistant'],
  responses: {
    200: { description: 'The switch.', schema: assistantProjectSettingsSchema },
    404: problem('No such project for this caller.'),
  },
});

export const putAssistantProjectSettingsRoute = defineRoute({
  operationId: 'putAssistantProjectSettings',
  method: 'put',
  path: '/v1/projects/{projectId}/ai-settings/assistant',
  summary: 'Switch the assistant on or off for a project',
  tags: ['assistant'],
  responses: {
    200: { description: 'The switch after the change.', schema: assistantProjectSettingsSchema },
    404: problem('No such project for this caller.'),
    409: STALE,
    428: NO_IF_MATCH,
  },
});

export const ASSISTANT_ROUTES = [
  getAssistantSettingsRoute,
  putAssistantSettingsRoute,
  getAssistantProjectSettingsRoute,
  putAssistantProjectSettingsRoute,
] as const;
