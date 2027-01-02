import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/**
 * The subcontractors a submittal may be prepared for: those the caller's own company appointed on
 * this project, by the contract register. A name and an id only, and nothing of another company.
 */
export const submittalSubcontractorSchema = z.strictObject({
  organisationId: z.uuid(),
  name: z.string(),
});
export type SubmittalSubcontractor = z.infer<typeof submittalSubcontractorSchema>;

export const submittalSubcontractorListSchema = z.object({
  data: z.array(submittalSubcontractorSchema),
});
export type SubmittalSubcontractorList = z.infer<typeof submittalSubcontractorListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const listSubmittalSubcontractorsRoute = defineRoute({
  operationId: 'listSubmittalSubcontractors',
  method: 'get',
  path: '/v1/projects/{projectId}/submittal-subcontractors',
  summary: 'The subcontractors your company appointed, by name.',
  tags: ['submittals'],
  responses: {
    200: { description: 'The list', schema: submittalSubcontractorListSchema },
    403: problem('Not allowed'),
    404: problem('The project does not exist for the caller'),
    422: problem('`STAGE_GATE_CLOSED`: at this stage of the project nothing can be submitted'),
  },
});
