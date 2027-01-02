/** The routes of a company's pay run. Company routes: only roles held in the company count. */
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { payRunPageSchema, payRunSchema } from './schemas.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['payroll'];
const RUN = '/v1/organisations/{organisationId}/pay-runs/{month}';

const step = (verb: string, operationId: string, summary: string, rules: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${RUN}/${verb}`,
    summary: `${summary} (If-Match)`,
    tags,
    responses: {
      200: { description: 'The run after the step.', schema: payRunSchema },
      409: problem('STALE_VERSION.'),
      422: problem(rules),
      428: problem('PRECONDITION_REQUIRED.'),
    },
  });

export const payRunRoutes = {
  get: defineRoute({
    operationId: 'getPayRun',
    method: 'get',
    path: RUN,
    summary: "A month's pay run with a page of its lines (keyset pagination)",
    tags,
    responses: {
      200: { description: 'The run.', schema: payRunPageSchema },
      404: problem('No run for this month, or not your company.'),
    },
  }),
  submit: step(
    'submit',
    'submitPayRun',
    'Hand a calculated run to finance',
    'PAY_RUN_STEP_NOT_ALLOWED or PAY_RUN_HAS_BLOCKED_LINES.',
  ),
  approve: step(
    'approve',
    'approvePayRun',
    'Approve a run that was handed over',
    'PAY_RUN_STEP_NOT_ALLOWED or PAY_RUN_SECOND_PERSON.',
  ),
  return: step(
    'return',
    'returnPayRun',
    'Send a run back with a reason',
    'PAY_RUN_STEP_NOT_ALLOWED.',
  ),
};

export const PAY_RUN_ROUTES = Object.values(payRunRoutes);
