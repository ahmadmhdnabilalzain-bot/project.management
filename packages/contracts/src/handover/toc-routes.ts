import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import { tocDetailSchema, tocListSchema } from './toc-schemas.js';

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
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  ...readProblems,
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const tags = ['handover'];
const LIST = '/v1/projects/{projectId}/tocs';
const ONE = `${LIST}/{tocId}`;

const toc = { description: 'The certificate.', schema: tocDetailSchema };

export const listTocsRoute = defineRoute({
  operationId: 'listTocs',
  method: 'get',
  path: LIST,
  summary: 'The taking-over certificates of a project',
  tags,
  responses: { 200: { description: 'They.', schema: tocListSchema }, ...readProblems },
});

export const getTocRoute = defineRoute({
  operationId: 'getToc',
  method: 'get',
  path: ONE,
  summary: 'One taking-over certificate, with what stays open',
  tags,
  responses: { 200: toc, ...readProblems },
});

export const createTocRoute = defineRoute({
  operationId: 'createToc',
  method: 'post',
  path: LIST,
  summary: 'The main contractor drafts a certificate for the whole of the works',
  tags,
  responses: { 201: toc, ...writeProblems },
});

export const updateTocRoute = defineRoute({
  operationId: 'updateToc',
  method: 'patch',
  path: ONE,
  summary: 'The requester edits the conditions, or the consultant records the completion date',
  tags,
  responses: {
    200: toc,
    ...writeProblems,
    428: problem('`If-Match` is missing.'),
  },
});

export const requestTocRoute = defineRoute({
  operationId: 'requestToc',
  method: 'post',
  path: `${ONE}/requests`,
  summary: 'Ask for the taking over; the gate must pass',
  tags,
  responses: { 200: toc, ...writeProblems },
});

export const withdrawTocRoute = defineRoute({
  operationId: 'withdrawToc',
  method: 'post',
  path: `${ONE}/withdrawals`,
  summary: 'Withdraw a certificate before its inspection begins',
  tags,
  responses: { 200: toc, ...writeProblems },
});
