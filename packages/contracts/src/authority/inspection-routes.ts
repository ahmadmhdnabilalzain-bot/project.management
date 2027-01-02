import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  authorityActionReopenSchema,
  authorityActionSchema,
  authorityAttendeeInputSchema,
  authorityVisitCancelSchema,
  authorityVisitCreateSchema,
  authorityVisitDetailSchema,
  authorityVisitListSchema,
  authorityVisitResultSchema,
  authorityVisitScheduleSchema,
  authorityVisitTakeOverSchema,
  listAuthorityVisitsQuerySchema,
} from './inspections.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const PROJECT = '/v1/projects/{projectId}';
const ROWS = `${PROJECT}/authority-inspections`;
const ONE = `${ROWS}/{inspectionId}`;
const ACTION = `${PROJECT}/authority-inspection-actions/{actionId}`;
const tags = ['authority-approvals'];
const hidden = problem('Missing, or no such project for this caller');
const refused = {
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: hidden,
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('The state or a reference does not allow it'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};
const changed = {
  200: { description: 'The visit after the change', schema: authorityVisitDetailSchema },
  ...refused,
};
const created = {
  201: { description: 'The visit', schema: authorityVisitDetailSchema },
  ...refused,
};
const actionChanged = {
  200: { description: 'The action after the change', schema: authorityActionSchema },
  ...refused,
};

export const createAuthorityVisitRoute = defineRoute({
  operationId: 'createAuthorityVisit',
  method: 'post',
  path: ROWS,
  summary: 'The main contractor requests a visit of an authority, or records an unannounced one.',
  tags,
  request: { body: authorityVisitCreateSchema },
  responses: created,
});

export const listAuthorityVisitsRoute = defineRoute({
  operationId: 'listAuthorityVisits',
  method: 'get',
  path: ROWS,
  summary: 'The visits of the project.',
  tags,
  request: { query: listAuthorityVisitsQuerySchema },
  responses: {
    200: { description: 'The visits', schema: authorityVisitListSchema },
    400: problem('Invalid query'),
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const getAuthorityVisitRoute = defineRoute({
  operationId: 'getAuthorityVisit',
  method: 'get',
  path: ONE,
  summary: 'One visit with its attendees and actions.',
  tags,
  responses: {
    200: { description: 'The visit', schema: authorityVisitDetailSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const scheduleAuthorityVisitRoute = defineRoute({
  operationId: 'scheduleAuthorityVisit',
  method: 'post',
  path: `${ONE}/schedule`,
  summary: 'The visit host records the time the authority gave. `If-Match`.',
  tags,
  request: { body: authorityVisitScheduleSchema },
  responses: changed,
});

export const holdAuthorityVisitRoute = defineRoute({
  operationId: 'holdAuthorityVisit',
  method: 'post',
  path: `${ONE}/mark-held`,
  summary: 'The visit happened. `If-Match`.',
  tags,
  responses: changed,
});

export const cancelAuthorityVisitRoute = defineRoute({
  operationId: 'cancelAuthorityVisit',
  method: 'post',
  path: `${ONE}/cancel`,
  summary: 'Calls off a visit that has not happened. `If-Match`.',
  tags,
  request: { body: authorityVisitCancelSchema },
  responses: changed,
});

export const recordAuthorityVisitResultRoute = defineRoute({
  operationId: 'recordAuthorityVisitResult',
  method: 'post',
  path: `${ONE}/record-result`,
  summary: 'The authority’s answer, its report and its comments as actions. `If-Match`.',
  tags,
  request: { body: authorityVisitResultSchema },
  responses: changed,
});

export const requestAuthorityReinspectionRoute = defineRoute({
  operationId: 'requestAuthorityReinspection',
  method: 'post',
  path: `${ONE}/request-reinspection`,
  summary: 'The next attempt of the same chain of visits.',
  tags,
  responses: created,
});

export const takeOverAuthorityVisitRoute = defineRoute({
  operationId: 'takeOverAuthorityVisit',
  method: 'post',
  path: `${ONE}/take-over`,
  summary: 'Hands the chain of a visit whose host left the project to a main contractor.',
  tags,
  request: { body: authorityVisitTakeOverSchema },
  responses: changed,
});

export const addAuthorityAttendeeRoute = defineRoute({
  operationId: 'addAuthorityAttendee',
  method: 'post',
  path: `${ONE}/attendees`,
  summary: 'Records who attends a visit.',
  tags,
  request: { body: authorityAttendeeInputSchema },
  responses: created,
});

export const markAuthorityActionDoneRoute = defineRoute({
  operationId: 'markAuthorityActionDone',
  method: 'post',
  path: `${ACTION}/done`,
  summary: 'The assigned company says the work is done. `If-Match`.',
  tags,
  responses: actionChanged,
});

export const closeAuthorityActionRoute = defineRoute({
  operationId: 'closeAuthorityAction',
  method: 'post',
  path: `${ACTION}/close`,
  summary: 'A second person confirms the work. `If-Match`.',
  tags,
  responses: actionChanged,
});

export const reopenAuthorityActionRoute = defineRoute({
  operationId: 'reopenAuthorityAction',
  method: 'post',
  path: `${ACTION}/reopen`,
  summary: 'A second person sends the work back as not done. `If-Match`.',
  tags,
  request: { body: authorityActionReopenSchema },
  responses: actionChanged,
});

export const AUTHORITY_INSPECTION_ROUTES = [
  createAuthorityVisitRoute,
  listAuthorityVisitsRoute,
  getAuthorityVisitRoute,
  scheduleAuthorityVisitRoute,
  holdAuthorityVisitRoute,
  cancelAuthorityVisitRoute,
  recordAuthorityVisitResultRoute,
  requestAuthorityReinspectionRoute,
  takeOverAuthorityVisitRoute,
  addAuthorityAttendeeRoute,
  markAuthorityActionDoneRoute,
  closeAuthorityActionRoute,
  reopenAuthorityActionRoute,
] as const;
