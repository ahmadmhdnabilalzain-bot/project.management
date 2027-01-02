import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  contractEventListSchema,
  contractEventSchema,
  mobilisationItemSchema,
  mobilisationListSchema,
  moneyTermListSchema,
  noticeDetailSchema,
  noticeListSchema,
  termListSchema,
  termSchema,
} from './schemas.js';

// Not annotated as `ResponseContract`: that would widen every route's answer to `unknown` for a client.
const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project, the contract or the record does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  ...readProblems,
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const PROJECT = '/v1/projects/{projectId}';
const CONTRACT = `${PROJECT}/contracts/{contractId}`;
const tags = ['commercial-terms'];

export const listContractTermsRoute = defineRoute({
  operationId: 'listContractTerms',
  method: 'get',
  path: `${CONTRACT}/terms`,
  summary: 'The periods and wordings of a contract, newest first; no amount and no rate',
  tags,
  responses: { 200: { description: 'The terms.', schema: termListSchema }, ...readProblems },
});

export const createContractTermRoute = defineRoute({
  operationId: 'createContractTerm',
  method: 'post',
  path: `${CONTRACT}/terms`,
  summary: 'State a period or a wording, from a date; a correction is a new row',
  tags,
  responses: { 201: { description: 'The term.', schema: termSchema }, ...writeProblems },
});

export const listContractMoneyTermsRoute = defineRoute({
  operationId: 'listContractMoneyTerms',
  method: 'get',
  path: `${CONTRACT}/money-terms`,
  summary: 'Rates and amounts of a contract, to the contracting parties only; audited',
  tags,
  responses: { 200: { description: 'The terms.', schema: moneyTermListSchema }, ...readProblems },
});

export const createContractMoneyTermRoute = defineRoute({
  operationId: 'createContractMoneyTerm',
  method: 'post',
  path: `${CONTRACT}/money-terms`,
  summary: 'State a rate or an amount, from a date',
  tags,
  responses: {
    204: { description: 'Stored. Nothing is repeated back.', schema: z.never() },
    ...writeProblems,
  },
});

export const listContractNoticesRoute = defineRoute({
  operationId: 'listContractNotices',
  method: 'get',
  path: `${PROJECT}/contract-notices`,
  summary: 'The notices of the caller’s contracts, newest served first',
  tags,
  responses: { 200: { description: 'The notices.', schema: noticeListSchema }, ...readProblems },
});

export const createContractNoticeRoute = defineRoute({
  operationId: 'createContractNotice',
  method: 'post',
  path: `${PROJECT}/contract-notices`,
  summary: 'Record a notice served under a contract',
  tags,
  responses: { 201: { description: 'The notice.', schema: noticeDetailSchema }, ...writeProblems },
});

export const getContractNoticeRoute = defineRoute({
  operationId: 'getContractNotice',
  method: 'get',
  path: `${PROJECT}/contract-notices/{noticeId}`,
  summary: 'One notice',
  tags,
  responses: { 200: { description: 'The notice.', schema: noticeDetailSchema }, ...readProblems },
});

export const closeContractNoticeRoute = defineRoute({
  operationId: 'closeContractNotice',
  method: 'post',
  path: `${PROJECT}/contract-notices/{noticeId}/close`,
  summary: 'Record the reply, or withdraw the notice (`If-Match`)',
  tags,
  responses: { 200: { description: 'The notice.', schema: noticeDetailSchema }, ...writeProblems },
});

export const listContractEventsRoute = defineRoute({
  operationId: 'listContractEvents',
  method: 'get',
  path: `${CONTRACT}/events`,
  summary: 'Site possession, commencement and taking-over of a contract',
  tags,
  responses: {
    200: { description: 'The events.', schema: contractEventListSchema },
    ...readProblems,
  },
});

export const createContractEventRoute = defineRoute({
  operationId: 'createContractEvent',
  method: 'post',
  path: `${CONTRACT}/events`,
  summary: 'Record an event of a contract; a correction is a new record',
  tags,
  responses: { 201: { description: 'The event.', schema: contractEventSchema }, ...writeProblems },
});

export const listMobilisationItemsRoute = defineRoute({
  operationId: 'listMobilisationItems',
  method: 'get',
  path: `${CONTRACT}/mobilisation`,
  summary: 'The mobilisation checklist of a contract, by due date',
  tags,
  responses: {
    200: { description: 'The checklist.', schema: mobilisationListSchema },
    ...readProblems,
  },
});

export const createMobilisationItemRoute = defineRoute({
  operationId: 'createMobilisationItem',
  method: 'post',
  path: `${CONTRACT}/mobilisation`,
  summary: 'Add a temporary facility or a permit to the checklist',
  tags,
  responses: {
    201: { description: 'The item.', schema: mobilisationItemSchema },
    ...writeProblems,
  },
});

export const updateMobilisationItemRoute = defineRoute({
  operationId: 'updateMobilisationItem',
  method: 'patch',
  path: `${CONTRACT}/mobilisation/{itemId}`,
  summary: 'Move a due date, record that an item is done, or withdraw it',
  tags,
  responses: {
    200: { description: 'The item.', schema: mobilisationItemSchema },
    ...writeProblems,
    428: problem('`If-Match` is missing.'),
  },
});

export const COMMERCIAL_TERMS_ROUTES = [
  listContractTermsRoute,
  createContractTermRoute,
  listContractMoneyTermsRoute,
  createContractMoneyTermRoute,
  listContractNoticesRoute,
  createContractNoticeRoute,
  getContractNoticeRoute,
  closeContractNoticeRoute,
  listContractEventsRoute,
  createContractEventRoute,
  listMobilisationItemsRoute,
  createMobilisationItemRoute,
  updateMobilisationItemRoute,
] as const;
