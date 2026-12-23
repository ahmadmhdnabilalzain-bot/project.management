import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { contractDatesSchema } from './dates.js';
import {
  contractAuthorityListSchema,
  contractListSchema,
  contractPartyChoiceListSchema,
  contractPartyListSchema,
  contractPartySchema,
  contractSchema,
  contractValueSchema,
} from './schemas.js';

// Not annotated as `ResponseContract`: that would widen every route's answer to `unknown` for a client.
const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  401: problem('Authentication required.'),
  404: problem('The project or the contract does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the contract does not exist for the caller.'),
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const notShown = problem('`CONTRACT_VALUE_NOT_SHOWN`: the value is not shown to this caller.');
const tags = ['contracts'];
const BASE = '/v1/projects/{projectId}/contracts';

export const listContractsRoute = defineRoute({
  operationId: 'listContracts',
  method: 'get',
  path: BASE,
  summary: 'The contract register of a project: headers only, no amounts',
  tags,
  responses: {
    200: { description: 'One page of headers.', schema: contractListSchema },
    ...readProblems,
  },
});

export const getContractRoute = defineRoute({
  operationId: 'getContract',
  method: 'get',
  path: `${BASE}/{contractId}`,
  summary: 'One contract header',
  tags,
  responses: {
    200: { description: 'The header.', schema: contractSchema },
    ...readProblems,
  },
});

export const listContractPartiesRoute = defineRoute({
  operationId: 'listContractParties',
  method: 'get',
  path: `${BASE}/{contractId}/parties`,
  summary: 'Who holds which role on a contract',
  tags,
  responses: {
    200: { description: 'The parties.', schema: contractPartyListSchema },
    ...readProblems,
  },
});

export const listContractPartyChoicesRoute = defineRoute({
  operationId: 'listContractPartyChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/contract-party-choices',
  summary: 'The companies of the project a contract may name, for whoever writes contracts',
  tags,
  responses: {
    200: { description: 'The companies.', schema: contractPartyChoiceListSchema },
    403: problem('The caller writes no contract.'),
    ...readProblems,
  },
});

export const createContractRoute = defineRoute({
  operationId: 'createContract',
  method: 'post',
  path: BASE,
  summary: 'Create a contract with its parties and, optionally, its value',
  tags,
  responses: {
    201: { description: 'The header as stored.', schema: contractSchema },
    ...writeProblems,
  },
});

export const updateContractRoute = defineRoute({
  operationId: 'updateContract',
  method: 'patch',
  path: `${BASE}/{contractId}`,
  summary: "Change a contract's header (`If-Match`)",
  tags,
  responses: {
    200: { description: 'The header as stored.', schema: contractSchema },
    ...writeProblems,
    428: problem('`If-Match` is missing.'),
  },
});

export const addContractPartyRoute = defineRoute({
  operationId: 'addContractParty',
  method: 'post',
  path: `${BASE}/{contractId}/parties`,
  summary: 'Give a participant a non-contracting role',
  tags,
  responses: {
    201: { description: 'The role as given.', schema: contractPartySchema },
    ...writeProblems,
  },
});

export const removeContractPartyRoute = defineRoute({
  operationId: 'removeContractParty',
  method: 'delete',
  path: `${BASE}/{contractId}/parties/{participantId}/roles/{role}`,
  summary: 'Take a non-contracting role from a participant (`If-Match` of the contract)',
  tags,
  responses: {
    200: { description: 'The role as taken away.', schema: contractPartySchema },
    ...writeProblems,
    428: problem('`If-Match` is missing.'),
  },
});

export const getContractValueRoute = defineRoute({
  operationId: 'getContractValue',
  method: 'get',
  path: `${BASE}/{contractId}/commercial`,
  summary: 'The value of a contract, for its two contracting parties. The read is audited',
  tags,
  responses: {
    200: { description: 'The value.', schema: contractValueSchema },
    403: notShown,
    ...readProblems,
  },
});

export const putContractValueRoute = defineRoute({
  operationId: 'putContractValue',
  method: 'put',
  path: `${BASE}/{contractId}/commercial`,
  summary: "Record the value, or change it (`If-Match` once it exists); the employer's side only",
  tags,
  responses: {
    200: { description: 'The value as stored.', schema: contractValueSchema },
    ...writeProblems,
  },
});

export const getContractAuthorityRoute = defineRoute({
  operationId: 'getContractAuthority',
  method: 'get',
  path: `${BASE}/{contractId}/authority/{participantId}`,
  summary: "A PMC's or PQS's delegation and approval limit. The read is audited",
  tags,
  responses: {
    200: { description: 'The delegations.', schema: contractAuthorityListSchema },
    403: notShown,
    ...readProblems,
  },
});

export const putContractAuthorityRoute = defineRoute({
  operationId: 'putContractAuthority',
  method: 'put',
  path: `${BASE}/{contractId}/authority/{participantId}`,
  summary:
    "Set a delegation and approval limit (`If-Match` of the contract); the employer's side only",
  tags,
  responses: {
    200: { description: 'The delegations.', schema: contractAuthorityListSchema },
    ...writeProblems,
    428: problem('`If-Match` is missing.'),
  },
});

export const getProjectContractDatesRoute = defineRoute({
  operationId: 'getProjectContractDates',
  method: 'get',
  path: '/v1/projects/{projectId}/contract-dates',
  summary: "The completion date of the project's primary main contract and its changes",
  tags,
  responses: {
    200: { description: 'The ledger.', schema: contractDatesSchema },
    ...readProblems,
  },
});

export const getContractDatesRoute = defineRoute({
  operationId: 'getContractDates',
  method: 'get',
  path: `${BASE}/{contractId}/dates`,
  summary: "A contract's completion date and its changes",
  tags,
  responses: {
    200: { description: 'The ledger.', schema: contractDatesSchema },
    ...readProblems,
  },
});

export const appendContractDateRoute = defineRoute({
  operationId: 'appendContractDate',
  method: 'post',
  path: `${BASE}/{contractId}/dates`,
  summary:
    "Record or correct the completion date (`If-Match` of the contract); the employer's side only",
  tags,
  responses: {
    201: { description: 'The ledger with the new entry.', schema: contractDatesSchema },
    ...writeProblems,
    428: problem('`If-Match` is missing.'),
  },
});
