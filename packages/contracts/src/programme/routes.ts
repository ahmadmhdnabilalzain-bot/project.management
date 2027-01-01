import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import { programmeReceiptSchema, programmeSchema } from './schemas.js';

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not see this.'),
  404: problem('The project, or its programme, does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body or `Idempotency-Key`.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project, or its programme, does not exist for the caller.'),
  422: problem('A rule refused the programme; see `code`. Nothing was changed.'),
};

export const getProgrammeRoute = defineRoute({
  operationId: 'getProgramme',
  method: 'get',
  path: '/v1/projects/{projectId}/programme',
  summary: 'The programme with its calculated dates, float and critical path',
  tags: ['programme'],
  responses: { 200: { description: 'The programme.', schema: programmeSchema }, ...readProblems },
});

export const createProgrammeRoute = defineRoute({
  operationId: 'createProgramme',
  method: 'post',
  path: '/v1/projects/{projectId}/programme',
  summary: 'Start the programme, with one calendar copied from the company calendar',
  tags: ['programme'],
  responses: {
    201: { description: 'The empty programme was created.', schema: programmeReceiptSchema },
    ...writeProblems,
    409: problem('The same `Idempotency-Key` is still in progress.'),
  },
});

export const changeProgrammeRoute = defineRoute({
  operationId: 'changeProgramme',
  method: 'post',
  path: '/v1/projects/{projectId}/programme/changes',
  summary:
    'Change activities, links, calendars or settings and recalculate (`If-Match`, `Idempotency-Key`)',
  tags: ['programme'],
  responses: {
    200: { description: 'The programme was recalculated.', schema: programmeReceiptSchema },
    ...writeProblems,
    409: problem(
      '`STALE_VERSION`: someone else changed it, or the same `Idempotency-Key` is in progress.',
    ),
    428: problem('`If-Match` is missing.'),
  },
});

export const PROGRAMME_ROUTES = [
  getProgrammeRoute,
  createProgrammeRoute,
  changeProgrammeRoute,
] as const;
