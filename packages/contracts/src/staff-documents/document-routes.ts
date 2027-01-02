import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { PRO_CASE_WORK_ROUTES } from './pro-case-work.js';
import { proCaseRoutes } from './pro-cases.js';
import { defineRoute } from '../route-contract.js';
import { z } from 'zod';
import {
  companyDocumentListSchema,
  companyDocumentSchema,
  personDocumentListSchema,
  personDocumentSchema,
  personRecordListSchema,
  personRecordSchema,
  revealedNumberSchema,
} from './documents.js';
import { expiryWatchSchema, heldCompaniesSchema } from './watch.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['staff-documents'];
const ORGANISATION = '/v1/organisations/{organisationId}';
const PEOPLE = `${ORGANISATION}/people`;
const PERSON = `${PEOPLE}/{personId}`;
const removedDocumentSchema = z.object({ documentId: z.uuid() });
const rules = problem(
  'REFERENCE_INVALID, DOCUMENT_TYPE_NOT_APPLICABLE, DOCUMENT_DATES_INVALID, ' +
    'DOCUMENT_STATE_INVALID, DOCUMENT_ALREADY_SUPERSEDED, DOCUMENT_NUMBER_REQUIRED or PERSON_OFFBOARDED.',
);
const versioned = { 409: problem('STALE_VERSION.'), 428: problem('PRECONDITION_REQUIRED.') };

/** The routes of one kind of document under `base`: list, create, read, change and the commands. */
function documentRoutes(base: string, name: string, what: string, one: z.ZodType, many: z.ZodType) {
  const item = `${base}/{documentId}`;
  const command = (verb: string, operation: string, summary: string) =>
    defineRoute({
      operationId: `${operation}${name}`,
      method: 'post',
      path: `${item}/${verb}`,
      summary,
      tags,
      responses: { 200: { description: 'Done.', schema: one }, 422: rules, ...versioned },
    });
  return {
    list: defineRoute({
      operationId: `list${name}s`,
      method: 'get',
      path: base,
      summary: `The ${what} of the company (keyset pagination)`,
      tags,
      responses: { 200: { description: 'A page.', schema: many } },
    }),
    create: defineRoute({
      operationId: `create${name}`,
      method: 'post',
      path: base,
      summary: `Add a draft to the ${what} (Idempotency-Key required)`,
      tags,
      responses: { 201: { description: 'Created.', schema: one }, 422: rules },
    }),
    get: defineRoute({
      operationId: `get${name}`,
      method: 'get',
      path: item,
      summary: `One of the ${what}`,
      tags,
      responses: { 200: { description: 'The document.', schema: one } },
    }),
    patch: defineRoute({
      operationId: `update${name}`,
      method: 'patch',
      path: item,
      summary: 'Change a draft (If-Match); once submitted, only who issued it',
      tags,
      responses: { 200: { description: 'Updated.', schema: one }, 422: rules, ...versioned },
    }),
    submit: command('submit', 'submit', 'Submit a draft, which makes it count (If-Match)'),
    archive: command('archive', 'archive', 'Archive a submitted document (If-Match)'),
    remove: defineRoute({
      operationId: `remove${name}`,
      method: 'delete',
      path: item,
      summary: 'Remove a draft that was never submitted (If-Match)',
      tags,
      responses: {
        200: { description: 'Removed.', schema: removedDocumentSchema },
        422: rules,
        ...versioned,
      },
    }),
    renew: defineRoute({
      operationId: `renew${name}`,
      method: 'post',
      path: `${item}/renewals`,
      summary: 'Open a draft that renews this document (Idempotency-Key required)',
      tags,
      responses: { 201: { description: 'Created.', schema: one }, 422: rules },
    }),
  };
}

export const companyDocumentRoutes = documentRoutes(
  `${ORGANISATION}/company-documents`,
  'CompanyDocument',
  'company documents',
  companyDocumentSchema,
  companyDocumentListSchema,
);

export const personDocumentRoutes = documentRoutes(
  `${PERSON}/documents`,
  'PersonDocument',
  'documents of a person',
  personDocumentSchema,
  personDocumentListSchema,
);

export const revealDocumentNumberRoute = defineRoute({
  operationId: 'revealPersonDocumentNumber',
  method: 'post',
  path: `${PERSON}/documents/{documentId}/reveal`,
  summary: 'The full number of a document, for a stated reason (audited, limited by the hour)',
  tags,
  responses: {
    200: { description: 'The number.', schema: revealedNumberSchema },
    422: rules,
    429: problem('Too many reveals in the last hour; see Retry-After.'),
  },
});

export const offboardPersonRoute = defineRoute({
  operationId: 'offboardPerson',
  method: 'post',
  path: `${PERSON}/offboard`,
  summary:
    'Close the record of a person who left: current documents are archived, drafts removed ' +
    '(If-Match and Idempotency-Key required)',
  tags,
  responses: {
    200: { description: 'Offboarded.', schema: personRecordSchema },
    422: problem('PERSON_LAST_DAY_NOT_ALLOWED or PERSON_OFFBOARDED.'),
    ...versioned,
  },
});

export const personRecordRoutes = {
  list: defineRoute({
    operationId: 'listPersonRecords',
    method: 'get',
    path: PEOPLE,
    summary: 'The people whose records the company holds, by name (keyset pagination)',
    tags,
    responses: { 200: { description: 'A page.', schema: personRecordListSchema } },
  }),
  search: defineRoute({
    operationId: 'searchPersonRecords',
    method: 'post',
    path: `${PEOPLE}/search`,
    summary: 'The people found by name or by the end of a paper number (keyset pagination)',
    tags,
    responses: { 200: { description: 'A page.', schema: personRecordListSchema } },
  }),
  create: defineRoute({
    operationId: 'createPersonRecord',
    method: 'post',
    path: PEOPLE,
    summary: 'Add a worker and their record (Idempotency-Key required)',
    tags,
    responses: { 201: { description: 'Created.', schema: personRecordSchema }, 422: rules },
  }),
  get: defineRoute({
    operationId: 'getPersonRecord',
    method: 'get',
    path: PERSON,
    summary: 'One person',
    tags,
    responses: { 200: { description: 'The record.', schema: personRecordSchema } },
  }),
  patch: defineRoute({
    operationId: 'updatePersonRecord',
    method: 'patch',
    path: PERSON,
    summary: "Change a person's job, emirate profile or regime (If-Match)",
    tags,
    responses: {
      200: { description: 'Updated.', schema: personRecordSchema },
      422: rules,
      ...versioned,
    },
  }),
};

export const expiryWatchRoute = defineRoute({
  operationId: 'getCompanyExpiryWatch',
  method: 'get',
  path: `${ORGANISATION}/expiry-watch`,
  summary: "The company's current papers that have expired or fall due, soonest first",
  tags,
  responses: { 200: { description: 'A page.', schema: expiryWatchSchema } },
});

export const heldCompaniesRoute = defineRoute({
  operationId: 'listHeldCompanies',
  method: 'get',
  path: `${ORGANISATION}/held-companies`,
  summary:
    'The companies whose papers this company holds: itself and, for a main contractor, its record-only companies',
  tags,
  responses: { 200: { description: 'The companies.', schema: heldCompaniesSchema } },
});

export const DOCUMENT_ROUTES = [
  expiryWatchRoute,
  heldCompaniesRoute,
  revealDocumentNumberRoute,
  offboardPersonRoute,
  ...Object.values(personRecordRoutes),
  ...Object.values(personDocumentRoutes),
  ...Object.values(companyDocumentRoutes),
  ...Object.values(proCaseRoutes),
  ...PRO_CASE_WORK_ROUTES,
];
