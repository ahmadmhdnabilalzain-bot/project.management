/**
 * Which consultant reviews a discipline (design 02 §2.13.3). Without a rule it is the lead
 * consultant. A rule is the only thing that changes that: nothing falls back silently.
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { disciplineCodeSchema } from './submittals.js';

export const routingRuleChangeSchema = z.strictObject({
  disciplineCode: disciplineCodeSchema,
  /** Null removes the rule: the lead consultant reviews again. */
  consultantOrganisationId: z.uuid().nullable(),
});
export type RoutingRuleChange = z.infer<typeof routingRuleChangeSchema>;

export const routingRulesSchema = z.object({
  data: z.array(
    z.object({
      disciplineCode: z.string(),
      consultantOrganisationId: z.uuid(),
      consultantName: z.string(),
    }),
  ),
});
export type RoutingRules = z.infer<typeof routingRulesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const path = '/v1/projects/{projectId}/review-routing-rules';

export const listRoutingRulesRoute = defineRoute({
  operationId: 'listRoutingRules',
  method: 'get',
  path,
  summary: 'The disciplines that go to a consultant other than the lead consultant.',
  tags: ['submittals'],
  responses: {
    200: { description: 'The rules', schema: routingRulesSchema },
    403: problem('Not allowed'),
    404: problem('Nothing there for the caller'),
  },
});

export const saveRoutingRuleRoute = defineRoute({
  operationId: 'saveRoutingRule',
  method: 'put',
  path,
  summary: 'Send a discipline to a consultant. Applies to what is submitted afterwards.',
  tags: ['submittals'],
  responses: {
    200: { description: 'The rules as they are now', schema: routingRulesSchema },
    400: problem('Invalid rule'),
    403: problem('Not allowed'),
    422: problem('The company is not a consultant of this project who signs in'),
  },
});
