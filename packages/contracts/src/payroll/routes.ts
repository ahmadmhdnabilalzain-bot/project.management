/** The routes of a company's pay run. Company routes: only roles held in the company count. */
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { payPersonSchema, payProfilePageSchema, payRunPageSchema, payRunSchema } from './schemas.js';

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
  calculate: defineRoute({
    operationId: 'calculatePayRun',
    method: 'post',
    path: `${RUN}/calculate`,
    summary: "Work out the month from pay terms and gate records, replacing the run's lines",
    tags,
    responses: {
      200: { description: 'The run.', schema: payRunSchema },
      409: problem('STALE_VERSION.'),
      422: problem(
        'PAY_RUN_NOBODY_TO_PAY, PAY_RUN_TOO_MANY_RECORDS, PAY_RULES_UNVERIFIED or PAY_RUN_STEP_NOT_ALLOWED.',
      ),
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

const PROFILES = '/v1/organisations/{organisationId}/pay-profiles';

export const payProfileRoutes = {
  list: defineRoute({
    operationId: 'listPayProfiles',
    method: 'get',
    path: PROFILES,
    summary: "The company's own workers with their newest pay terms (keyset pagination)",
    tags,
    responses: { 200: { description: 'A page of workers.', schema: payProfilePageSchema } },
  }),
  save: defineRoute({
    operationId: 'savePayProfile',
    method: 'put',
    path: `${PROFILES}/{workerId}`,
    summary: 'Add a revision of the pay terms of a worker; earlier revisions stay',
    tags,
    responses: {
      200: { description: 'The worker with the new terms.', schema: payPersonSchema },
      409: problem('STALE_VERSION.'),
      422: problem('PAY_PROFILE_NOT_OWN_WORKER.'),
    },
  }),
};

export const PAY_PROFILE_ROUTES = Object.values(payProfileRoutes);
