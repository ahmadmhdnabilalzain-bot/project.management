/** The names and places the authority screens show in place of ids, and may offer in a form. */
import { z } from 'zod';
import { inspectionNodeSchema } from '../quality/inspections.js';
import { defineRoute } from '../route-contract.js';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';

export const authorityChoicesSchema = z.object({
  /** The companies that are or were on the project. */
  companies: z.array(
    z.object({
      id: z.uuid(),
      nameEn: z.string(),
      nameAr: z.string().nullable(),
      partyTypes: z.array(z.string()),
      /** Still on the project. Only such a company is offered; all of them are named. */
      isActive: z.boolean(),
    }),
  ),
  /** The places of the project a visit may name, in tree order. */
  locations: z.array(inspectionNodeSchema),
  /** The authority keys the project's requirements name. */
  authorityKeys: z.array(z.string()),
});
export type AuthorityChoices = z.infer<typeof authorityChoicesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const getAuthorityChoicesRoute = defineRoute({
  operationId: 'getAuthorityChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/authority-choices',
  summary: 'The companies, places and authorities of the project, for the authority screens.',
  tags: ['authority-approvals'],
  responses: {
    200: { description: 'The choices', schema: authorityChoicesSchema },
    403: problem('Not allowed'),
    404: problem('Missing, or no such project for this caller'),
  },
});
