import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';

export const projectIdParamSchema = z.uuid();

export const projectFormSchema = z.object({
  definitionId: z.uuid(),
  key: z.string(),
  kind: z.string(),
  versionId: z.uuid(),
  number: z.number().int(),
  /** `project` is an override of the tenant's definition for this project. */
  scope: z.enum(['tenant', 'project']),
  documentSha256: z.string(),
});
export type ProjectFormResponse = z.infer<typeof projectFormSchema>;

export const projectFormListSchema = z.object({
  items: z.array(projectFormSchema),
  nextCursor: z.string().nullable(),
});
export type ProjectFormListResponse = z.infer<typeof projectFormListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const listProjectFormsRoute = defineRoute({
  operationId: 'listProjectForms',
  method: 'get',
  path: '/v1/projects/{projectId}/forms',
  summary: 'The published form version a project uses, per definition.',
  tags: ['project-forms'],
  responses: {
    200: { description: 'One page, ordered by key.', schema: projectFormListSchema },
    400: problem('Invalid query.'),
    401: problem('Authentication is required.'),
    403: problem('The role does not allow this.'),
    404: problem('No such project.'),
  },
});
