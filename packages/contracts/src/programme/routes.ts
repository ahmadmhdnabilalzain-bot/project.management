import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { getLookAheadRoute } from './look-ahead.js';
import {
  commitActivityRoute,
  getWeeklyPlanRoute,
  recordCommitmentResultRoute,
  removeCommitmentRoute,
} from './weekly-plan.js';
import {
  compareProgrammeVersionRoute,
  listProgrammeVersionsRoute,
  saveProgrammeVersionRoute,
} from './versions.js';
import { programmeNodesSchema, programmeReceiptSchema, programmeSchema } from './schemas.js';

const problem = (description: string) => ({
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

const fileRoute = <const P extends string>(
  operationId: string,
  path: P,
  summary: string,
  contentType: string,
) =>
  defineRoute({
    operationId,
    method: 'get',
    path,
    summary,
    tags: ['programme'],
    responses: {
      200: { description: 'The file, built from the programme.', schema: z.string(), contentType },
      422: problem('The format cannot hold the programme; see `code`.'),
      ...readProblems,
    },
  });

export const exportProgrammeXerRoute = fileRoute(
  'exportProgrammeXer',
  '/v1/projects/{projectId}/programme/export.xer',
  'The programme as a Primavera XER file',
  'application/octet-stream',
);

export const exportProgrammeMspRoute = fileRoute(
  'exportProgrammeMsp',
  '/v1/projects/{projectId}/programme/export.xml',
  'The programme as a Microsoft Project XML file',
  'application/xml',
);

export const exportProgrammeBaselineRoute = fileRoute(
  'exportProgrammeBaseline',
  '/v1/projects/{projectId}/programme/baseline.csv',
  'The programme rolled up to the baseline file that the progress import reads',
  'text/csv',
);

export const listProgrammeNodesRoute = defineRoute({
  operationId: 'listProgrammeNodes',
  method: 'get',
  path: '/v1/projects/{projectId}/programme/nodes',
  summary: 'The work breakdown of the project, for placing activities',
  tags: ['programme'],
  responses: {
    200: { description: 'The nodes, parents before children.', schema: programmeNodesSchema },
    ...readProblems,
  },
});

const ownerChange = {
  method: 'post',
  tags: ['programme'],
  responses: {
    200: { description: 'The programme has its new owner.', schema: programmeReceiptSchema },
    ...writeProblems,
    409: problem(
      '`STALE_VERSION`: someone else changed it, or the same `Idempotency-Key` is in progress.',
    ),
    428: problem('`If-Match` is missing.'),
  },
} as const;

export const changeProgrammeOwnerRoute = defineRoute({
  ...ownerChange,
  operationId: 'changeProgrammeOwner',
  path: '/v1/projects/{projectId}/programme/owner',
  summary:
    'The client names another main contractor as owner, once the owner is no longer one (`If-Match`, `Idempotency-Key`)',
});

export const changeProgrammeOwnerAsHostRoute = defineRoute({
  ...ownerChange,
  operationId: 'changeProgrammeOwnerAsHost',
  path: '/v1/projects/{projectId}/programme/host-owner',
  summary: 'The same, by an administrator of the host company (`If-Match`, `Idempotency-Key`)',
});

export const PROGRAMME_ROUTES = [
  getLookAheadRoute,
  getWeeklyPlanRoute,
  commitActivityRoute,
  recordCommitmentResultRoute,
  removeCommitmentRoute,
  saveProgrammeVersionRoute,
  listProgrammeVersionsRoute,
  compareProgrammeVersionRoute,
  listProgrammeNodesRoute,
  exportProgrammeXerRoute,
  exportProgrammeMspRoute,
  exportProgrammeBaselineRoute,
  changeProgrammeOwnerRoute,
  changeProgrammeOwnerAsHostRoute,
  getProgrammeRoute,
  createProgrammeRoute,
  changeProgrammeRoute,
] as const;
