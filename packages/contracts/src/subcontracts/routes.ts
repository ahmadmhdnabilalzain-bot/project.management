import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  backChargeDetailSchema,
  subcontractCreatedSchema,
  subcontractDetailSchema,
  subcontractListSchema,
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
  404: problem('The project or the record does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  ...readProblems,
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const PROJECT = '/v1/projects/{projectId}';
const SUBCONTRACT = `${PROJECT}/subcontracts/{contractId}`;
const BACK_CHARGE = `${PROJECT}/back-charges/{backChargeId}`;
const tags = ['subcontracts'];

export const listSubcontractsRoute = defineRoute({
  operationId: 'listSubcontracts',
  method: 'get',
  path: `${PROJECT}/subcontracts`,
  summary: 'The subcontracts the caller’s company employs; nobody else’s',
  tags,
  responses: {
    200: { description: 'The subcontracts.', schema: subcontractListSchema },
    ...readProblems,
  },
});

export const getSubcontractRoute = defineRoute({
  operationId: 'getSubcontract',
  method: 'get',
  path: SUBCONTRACT,
  summary: 'One subcontract with its terms and back-charges; by its main contractor',
  tags,
  responses: {
    200: { description: 'The subcontract.', schema: subcontractDetailSchema },
    ...readProblems,
  },
});

const created = {
  201: { description: 'Recorded. No amount is repeated back.', schema: subcontractCreatedSchema },
  ...writeProblems,
};

export const addSubcontractTermsRoute = defineRoute({
  operationId: 'addSubcontractTerms',
  method: 'post',
  path: `${SUBCONTRACT}/terms`,
  summary: 'Record a new version of the terms (`Idempotency-Key`)',
  tags,
  responses: created,
});

export const raiseBackChargeRoute = defineRoute({
  operationId: 'raiseBackCharge',
  method: 'post',
  path: `${SUBCONTRACT}/back-charges`,
  summary: 'Raise a back-charge on a subcontractor (`Idempotency-Key`)',
  tags,
  responses: created,
});

export const getBackChargeRoute = defineRoute({
  operationId: 'getBackCharge',
  method: 'get',
  path: BACK_CHARGE,
  summary: 'One back-charge',
  tags,
  responses: {
    200: { description: 'The back-charge.', schema: backChargeDetailSchema },
    ...readProblems,
  },
});

const changed = {
  200: { description: 'The back-charge.', schema: backChargeDetailSchema },
  ...writeProblems,
};

export const changeBackChargeRoute = defineRoute({
  operationId: 'changeBackCharge',
  method: 'put',
  path: BACK_CHARGE,
  summary: 'Correct a back-charge before its notice (`If-Match`)',
  tags,
  responses: changed,
});

export const notifyBackChargeRoute = defineRoute({
  operationId: 'notifyBackCharge',
  method: 'post',
  path: `${BACK_CHARGE}/notify`,
  summary: 'Record the day the subcontractor was given notice (`If-Match`)',
  tags,
  responses: changed,
});

export const answerBackChargeRoute = defineRoute({
  operationId: 'answerBackCharge',
  method: 'post',
  path: `${BACK_CHARGE}/answer`,
  summary: 'Record the subcontractor’s answer (`If-Match`)',
  tags,
  responses: changed,
});

export const withdrawBackChargeRoute = defineRoute({
  operationId: 'withdrawBackCharge',
  method: 'post',
  path: `${BACK_CHARGE}/withdraw`,
  summary: 'Drop a back-charge, saying why (`If-Match`)',
  tags,
  responses: changed,
});

export const SUBCONTRACTS_ROUTES = [
  listSubcontractsRoute,
  getSubcontractRoute,
  addSubcontractTermsRoute,
  raiseBackChargeRoute,
  getBackChargeRoute,
  changeBackChargeRoute,
  notifyBackChargeRoute,
  answerBackChargeRoute,
  withdrawBackChargeRoute,
] as const;
