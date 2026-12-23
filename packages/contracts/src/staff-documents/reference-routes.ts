import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  documentTypeListSchema,
  documentTypeSchema,
  staffRoleListSchema,
  requirementListSchema,
  requirementWriteSchema,
  settingsSchema,
} from './reference.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['staff-documents'];
const BASE = '/v1/compliance';
const stale = problem('STALE_VERSION.');
const noIfMatch = problem('PRECONDITION_REQUIRED.');

export const listDocumentTypesRoute = defineRoute({
  operationId: 'listDocumentTypes',
  method: 'get',
  path: `${BASE}/document-types`,
  summary: 'The document types of the tenant (keyset pagination)',
  tags,
  responses: { 200: { description: 'A page of types.', schema: documentTypeListSchema } },
});

export const createDocumentTypeRoute = defineRoute({
  operationId: 'createDocumentType',
  method: 'post',
  path: `${BASE}/document-types`,
  summary: 'Add a tenant document type (Idempotency-Key required)',
  tags,
  responses: {
    201: { description: 'Created.', schema: documentTypeSchema },
    422: problem('DOCUMENT_TYPE_CODE_DUPLICATE.'),
  },
});

export const patchDocumentTypeRoute = defineRoute({
  operationId: 'updateDocumentType',
  method: 'patch',
  path: `${BASE}/document-types/{documentTypeId}`,
  summary: 'Change the names, alert defaults or active flag of a document type (If-Match)',
  tags,
  responses: {
    200: { description: 'Updated.', schema: documentTypeSchema },
    409: stale,
    422: problem('DOCUMENT_TYPE_LOCKED.'),
    428: noIfMatch,
  },
});

export const listStaffRolesRoute = defineRoute({
  operationId: 'listStaffRoles',
  method: 'get',
  path: `${BASE}/staff-roles`,
  summary: 'The staff roles of the tenant (keyset pagination)',
  tags,
  responses: { 200: { description: 'A page of roles.', schema: staffRoleListSchema } },
});

export const listRequirementsRoute = defineRoute({
  operationId: 'listDocumentRequirements',
  method: 'get',
  path: `${BASE}/requirements`,
  summary: 'The required-documents matrix (keyset pagination)',
  tags,
  responses: { 200: { description: 'A page of rows.', schema: requirementListSchema } },
});

const ruleCodes = problem(
  'REFERENCE_INVALID, DOCUMENT_TYPE_NOT_APPLICABLE, REQUIREMENT_DUPLICATE or REQUIREMENT_LOCKED.',
);

export const createRequirementRoute = defineRoute({
  operationId: 'createDocumentRequirement',
  method: 'post',
  path: `${BASE}/requirements`,
  summary: 'Add a row to the required-documents matrix (Idempotency-Key required)',
  tags,
  responses: { 201: { description: 'Created.', schema: requirementWriteSchema }, 422: ruleCodes },
});

export const patchRequirementRoute = defineRoute({
  operationId: 'updateDocumentRequirement',
  method: 'patch',
  path: `${BASE}/requirements/{requirementId}`,
  summary: 'Change a matrix row (If-Match)',
  tags,
  responses: {
    200: { description: 'Updated.', schema: requirementWriteSchema },
    409: stale,
    422: ruleCodes,
    428: noIfMatch,
  },
});

export const deleteRequirementRoute = defineRoute({
  operationId: 'deactivateDocumentRequirement',
  method: 'delete',
  path: `${BASE}/requirements/{requirementId}`,
  summary: 'Deactivate a matrix row (If-Match); nothing is ever deleted',
  tags,
  responses: {
    200: { description: 'Deactivated.', schema: requirementWriteSchema },
    409: stale,
    422: ruleCodes,
    428: noIfMatch,
  },
});

export const getSettingsRoute = defineRoute({
  operationId: 'getComplianceSettings',
  method: 'get',
  path: `${BASE}/settings`,
  summary: "The tenant's alert defaults",
  tags,
  responses: { 200: { description: 'The settings.', schema: settingsSchema } },
});

export const putSettingsRoute = defineRoute({
  operationId: 'replaceComplianceSettings',
  method: 'put',
  path: `${BASE}/settings`,
  summary: "Replace the tenant's alert defaults (If-Match)",
  tags,
  responses: {
    200: { description: 'Replaced.', schema: settingsSchema },
    409: stale,
    428: noIfMatch,
  },
});
