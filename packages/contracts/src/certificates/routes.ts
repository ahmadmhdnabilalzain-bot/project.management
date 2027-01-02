import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { certificateDetailSchema, certificateListSchema } from './schemas.js';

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

const LIST = '/v1/projects/{projectId}/payment-certificates';
const ONE = `${LIST}/{certificateId}`;
const tags = ['certificates'];
const certificate = { description: 'The certificate.', schema: certificateDetailSchema };

export const listCertificatesRoute = defineRoute({
  operationId: 'listPaymentCertificates',
  method: 'get',
  path: LIST,
  summary: 'The payment certificates of the caller’s company; nobody else’s',
  tags,
  responses: {
    200: { description: 'The certificates.', schema: certificateListSchema },
    ...readProblems,
  },
});

export const createCertificateRoute = defineRoute({
  operationId: 'createPaymentCertificate',
  method: 'post',
  path: LIST,
  summary: 'Start the next certificate of a main contract from a bill (`Idempotency-Key`)',
  tags,
  responses: { 201: certificate, ...writeProblems },
});

export const getCertificateRoute = defineRoute({
  operationId: 'getPaymentCertificate',
  method: 'get',
  path: ONE,
  summary: 'One certificate with its lines; by the company that raised it',
  tags,
  responses: { 200: certificate, ...readProblems },
});

export const saveCertificateRoute = defineRoute({
  operationId: 'savePaymentCertificate',
  method: 'put',
  path: ONE,
  summary: 'Save the progress and figures of a draft (`If-Match`)',
  tags,
  responses: { 200: certificate, ...writeProblems },
});

export const issueCertificateRoute = defineRoute({
  operationId: 'issuePaymentCertificate',
  method: 'post',
  path: `${ONE}/issue`,
  summary: 'Freeze a draft; an issued certificate never changes (`If-Match`)',
  tags,
  responses: { 200: certificate, ...writeProblems },
});

export const CERTIFICATES_ROUTES = [
  listCertificatesRoute,
  createCertificateRoute,
  getCertificateRoute,
  saveCertificateRoute,
  issueCertificateRoute,
] as const;
