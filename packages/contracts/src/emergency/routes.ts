import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import { emergencyPlanSchema } from './schemas.js';

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the record does not exist for the caller.'),
};
const writeProblems = {
  ...readProblems,
  400: problem('Bad body or `Idempotency-Key`.'),
  409: problem('`STALE_VERSION`, `CONFLICT`, or the same `Idempotency-Key` is still in progress.'),
  422: problem(
    'EMERGENCY_PLAN_EMPTY, EMERGENCY_LIST_FULL, EMERGENCY_REORDER_INCOMPLETE, REFERENCE_INVALID, MONEY_IN_TEXT or IDEMPOTENCY_KEY_REUSED.',
  ),
};
const changeProblems = { ...writeProblems, 428: problem('`If-Match` is missing.') };
/** Every write answers with the whole tree, so the page never shows a stale order. */
const tree = { description: 'The tree.', schema: emergencyPlanSchema };
const written = { 200: tree, ...writeProblems };
const changed = { 200: tree, ...changeProblems };
const tags = ['emergency'];
const BASE = '/v1/projects/{projectId}';
const PLAN = `${BASE}/emergency-plan` as const;
const ENTRIES = `${BASE}/emergency-entries` as const;
const ENTRY = `${ENTRIES}/{entryId}` as const;
const EXTERNALS = `${BASE}/emergency-external-contacts` as const;
const EXTERNAL = `${EXTERNALS}/{contactId}` as const;

export const getEmergencyPlanRoute = defineRoute({
  operationId: 'getEmergencyPlan',
  method: 'get',
  path: PLAN,
  summary: 'Who to call, in what order, for each kind of emergency',
  tags,
  responses: { 200: tree, ...readProblems },
});
export const getEmergencyPosterRoute = defineRoute({
  operationId: 'getEmergencyPoster',
  method: 'get',
  path: `${PLAN}/poster`,
  summary: 'The tree as it is printed now; refused while no list has a line',
  tags,
  responses: { 200: tree, ...readProblems, 422: problem('EMERGENCY_PLAN_EMPTY.') },
});
export const setUpEmergencyPlanRoute = defineRoute({
  operationId: 'setUpEmergencyPlan',
  method: 'post',
  path: PLAN,
  summary: 'Start the plan with the public numbers suggested (Idempotency-Key required)',
  tags,
  responses: written,
});
export const updateEmergencyPlanRoute = defineRoute({
  operationId: 'updateEmergencyPlan',
  method: 'patch',
  path: PLAN,
  summary: 'Change the site address and the gate note (`If-Match`)',
  tags,
  responses: changed,
});
export const confirmEmergencyPlanRoute = defineRoute({
  operationId: 'confirmEmergencyPlan',
  method: 'post',
  path: `${PLAN}/confirm`,
  summary: 'Confirm the plan, which activates the suggested lines (Idempotency-Key required)',
  tags,
  responses: written,
});
export const createEmergencyEntryRoute = defineRoute({
  operationId: 'createEmergencyEntry',
  method: 'post',
  path: ENTRIES,
  summary: 'Add a line to the end of a call list (Idempotency-Key required)',
  tags,
  responses: written,
});
export const updateEmergencyEntryRoute = defineRoute({
  operationId: 'updateEmergencyEntry',
  method: 'patch',
  path: ENTRY,
  summary: 'Change a line (`If-Match`)',
  tags,
  responses: changed,
});
export const retireEmergencyEntryRoute = defineRoute({
  operationId: 'retireEmergencyEntry',
  method: 'post',
  path: `${ENTRY}/retire`,
  summary: 'Take a line off its list, with a reason (Idempotency-Key required)',
  tags,
  responses: written,
});
export const reorderEmergencyEntriesRoute = defineRoute({
  operationId: 'reorderEmergencyEntries',
  method: 'post',
  path: `${ENTRIES}/reorder`,
  summary: 'Set the call order of one list (Idempotency-Key required)',
  tags,
  responses: written,
});
export const createEmergencyExternalRoute = defineRoute({
  operationId: 'createEmergencyExternalContact',
  method: 'post',
  path: EXTERNALS,
  summary: 'Record an outside service of this project (Idempotency-Key required)',
  tags,
  responses: written,
});
export const updateEmergencyExternalRoute = defineRoute({
  operationId: 'updateEmergencyExternalContact',
  method: 'patch',
  path: EXTERNAL,
  summary: 'Change an outside service (`If-Match`)',
  tags,
  responses: changed,
});
export const retireEmergencyExternalRoute = defineRoute({
  operationId: 'retireEmergencyExternalContact',
  method: 'post',
  path: `${EXTERNAL}/retire`,
  summary: 'Retire an outside service that no line calls, with a reason (Idempotency-Key required)',
  tags,
  responses: written,
});

export const EMERGENCY_ROUTES = [
  getEmergencyPlanRoute,
  getEmergencyPosterRoute,
  setUpEmergencyPlanRoute,
  updateEmergencyPlanRoute,
  confirmEmergencyPlanRoute,
  createEmergencyEntryRoute,
  reorderEmergencyEntriesRoute,
  updateEmergencyEntryRoute,
  retireEmergencyEntryRoute,
  createEmergencyExternalRoute,
  updateEmergencyExternalRoute,
  retireEmergencyExternalRoute,
] as const;
