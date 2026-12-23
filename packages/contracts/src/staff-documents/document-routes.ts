import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import type { z } from 'zod';
import {
  companyDocumentListSchema,
  companyDocumentSchema,
  personDocumentListSchema,
  personDocumentSchema,
  personRecordListSchema,
  personRecordSchema,
} from './documents.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['staff-documents'];
const ORGANISATION = '/v1/organisations/{organisationId}';
const PEOPLE = `${ORGANISATION}/people`;
const PERSON = `${PEOPLE}/{personId}`;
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

export const personRecordRoutes = {
  list: defineRoute({
    operationId: 'listPersonRecords',
    method: 'get',
    path: PEOPLE,
    summary: 'The people whose records the company holds (keyset pagination)',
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

export const DOCUMENT_ROUTES = [
  ...Object.values(personRecordRoutes),
  ...Object.values(personDocumentRoutes),
  ...Object.values(companyDocumentRoutes),
];
