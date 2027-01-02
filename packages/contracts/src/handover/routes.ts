import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import {
  closeoutItemDetailSchema,
  closeoutItemListSchema,
  generateCloseoutItemsResultSchema,
  handoverAttestationListSchema,
  handoverAttestationSchema,
  handoverMeterSchema,
  handoverPackageIssueListSchema,
  handoverPackageIssueSchema,
  handoverSettingsSchema,
} from './schemas.js';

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
const BASE = '/v1/projects/{projectId}';
const ITEMS = `${BASE}/closeout-items`;
const ITEM = `${ITEMS}/{itemId}`;

const item = { description: 'The item.', schema: closeoutItemDetailSchema };
const settings = { description: 'The settings.', schema: handoverSettingsSchema };

export const getHandoverMeterRoute = defineRoute({
  operationId: 'getHandoverMeter',
  method: 'get',
  path: `${BASE}/handover-meter`,
  summary: 'How ready the project is to be handed over, and what still blocks it, by name',
  tags,
  responses: { 200: { description: 'The meter.', schema: handoverMeterSchema }, ...readProblems },
});

export const getHandoverSettingsRoute = defineRoute({
  operationId: 'getHandoverSettings',
  method: 'get',
  path: `${BASE}/handover-settings`,
  summary: 'How the readiness meter is weighted and how long a review may take',
  tags,
  responses: { 200: settings, ...readProblems },
});

export const updateHandoverSettingsRoute = defineRoute({
  operationId: 'updateHandoverSettings',
  method: 'put',
  path: `${BASE}/handover-settings`,
  summary: 'Change the handover settings (`If-Match`, which the first change does not send)',
  tags,
  responses: { 200: settings, ...writeProblems },
});

export const listCloseoutItemsRoute = defineRoute({
  operationId: 'listCloseoutItems',
  method: 'get',
  path: ITEMS,
  summary: 'The handover package: every item, its status and who holds it',
  tags,
  responses: {
    200: { description: 'A page of items, by reference.', schema: closeoutItemListSchema },
    400: problem('Invalid query or cursor.'),
    ...readProblems,
  },
});

export const createCloseoutItemRoute = defineRoute({
  operationId: 'createCloseoutItem',
  method: 'post',
  path: ITEMS,
  summary: 'Add an item to the handover package',
  tags,
  responses: { 201: item, ...writeProblems },
});

export const generateCloseoutItemsRoute = defineRoute({
  operationId: 'generateCloseoutItems',
  method: 'post',
  path: `${BASE}/closeout-checklist`,
  summary: 'Add the standard items the package does not have yet',
  tags,
  responses: {
    200: { description: 'How many were added.', schema: generateCloseoutItemsResultSchema },
    ...writeProblems,
  },
});

export const getCloseoutItemRoute = defineRoute({
  operationId: 'getCloseoutItem',
  method: 'get',
  path: ITEM,
  summary: 'One item with every round submitted',
  tags,
  responses: { 200: item, ...readProblems },
});

export const updateCloseoutItemRoute = defineRoute({
  operationId: 'updateCloseoutItem',
  method: 'patch',
  path: ITEM,
  summary: 'Change an item that is not in review or accepted (`If-Match`)',
  tags,
  responses: { 200: item, ...writeProblems },
});

export const submitCloseoutItemRoute = defineRoute({
  operationId: 'submitCloseoutItem',
  method: 'post',
  path: `${ITEM}/rounds`,
  summary: 'Submit the files of an item for review',
  tags,
  responses: { 201: item, ...writeProblems },
});

export const setCloseoutApplicabilityRoute = defineRoute({
  operationId: 'setCloseoutApplicability',
  method: 'put',
  path: `${ITEM}/applicability`,
  summary: 'Say that an item does not apply, with a reason, or that it does again (`If-Match`)',
  tags,
  responses: { 200: item, ...writeProblems },
});

export const listHandoverAttestationsRoute = defineRoute({
  operationId: 'listHandoverAttestations',
  method: 'get',
  path: `${BASE}/handover-attestations`,
  summary: 'What the employer has taken on itself, with its reasons',
  tags,
  responses: {
    200: { description: 'The attestations.', schema: handoverAttestationListSchema },
    ...readProblems,
  },
});

export const recordHandoverAttestationRoute = defineRoute({
  operationId: 'recordHandoverAttestation',
  method: 'post',
  path: `${BASE}/handover-attestations`,
  summary: 'The employer accepts what the platform cannot decide, with a reason',
  tags,
  responses: {
    201: { description: 'The attestation.', schema: handoverAttestationSchema },
    ...writeProblems,
  },
});

export const revokeHandoverAttestationRoute = defineRoute({
  operationId: 'revokeHandoverAttestation',
  method: 'post',
  path: `${BASE}/handover-attestations/{attestationId}/revoke`,
  summary: 'The employer takes an attestation back',
  tags,
  responses: {
    200: { description: 'The attestation.', schema: handoverAttestationSchema },
    ...writeProblems,
  },
});

export const requestCloseoutWaiverRoute = defineRoute({
  operationId: 'requestCloseoutWaiver',
  method: 'post',
  path: `${ITEM}/waiver-requests`,
  summary: 'Ask the employer to waive an item, with a reason',
  tags,
  responses: { 201: item, ...writeProblems },
});

export const requestCloseoutDueDateRoute = defineRoute({
  operationId: 'requestCloseoutDueDate',
  method: 'post',
  path: `${ITEM}/due-date-requests`,
  summary: 'The provider asks the reviewer for a new due date, with a reason',
  tags,
  responses: { 201: item, ...writeProblems },
});

export const reopenCloseoutItemRoute = defineRoute({
  operationId: 'reopenCloseoutItem',
  method: 'post',
  path: `${ITEM}/reopenings`,
  summary: 'Reopen an accepted item, with a reason',
  tags,
  responses: { 201: item, ...writeProblems },
});

const ISSUES = `${BASE}/handover-package-issues`;

export const listHandoverPackageIssuesRoute = defineRoute({
  operationId: 'listHandoverPackageIssues',
  method: 'get',
  path: ISSUES,
  summary: 'Every issue of the handover package, newest first',
  tags,
  responses: {
    200: { description: 'The issues.', schema: handoverPackageIssueListSchema },
    ...readProblems,
  },
});

export const issueHandoverPackageRoute = defineRoute({
  operationId: 'issueHandoverPackage',
  method: 'post',
  path: ISSUES,
  summary: 'Send the accepted files of the complete package for record, by transmittal',
  tags,
  responses: {
    201: { description: 'The issue.', schema: handoverPackageIssueSchema },
    ...writeProblems,
  },
});
