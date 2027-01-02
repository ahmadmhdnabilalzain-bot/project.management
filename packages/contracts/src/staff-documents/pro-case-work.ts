import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, type RouteContract } from '../route-contract.js';
import { renewCompanyDocumentSchema, renewPersonDocumentSchema } from './documents.js';
import { proCaseItemSchema, proCaseSchema } from './pro-cases.js';
import { scanRoutes } from './scan-routes.js';

/**
 * The work on a PRO case: the renewed paper the PRO uploads, the files of the papers the case
 * names, and who works it (staff documents design sections 6.3 and 6.4). The case is the PRO's
 * only permission on a document.
 */

/** A renewal the PRO uploads is a draft: HR submits it. */
export const proPersonRenewalSchema = renewPersonDocumentSchema.omit({ submit: true });
export type ProPersonRenewal = z.infer<typeof proPersonRenewalSchema>;
export const proCompanyRenewalSchema = renewCompanyDocumentSchema.omit({ submit: true });
export type ProCompanyRenewal = z.infer<typeof proCompanyRenewalSchema>;

/** `null` hands the case back to the pool. */
export const assignProCaseSchema = z.strictObject({ proUserId: z.uuid().nullable() });
export type AssignProCase = z.infer<typeof assignProCaseSchema>;

/** Why HR takes a paper off a case. Free text of the company: never an identity number. */
export const removeProCaseItemSchema = z.strictObject({
  reason: z.string().trim().min(1).max(1000),
});
export type RemoveProCaseItem = z.infer<typeof removeProCaseItemSchema>;

export const proListSchema = z.object({
  data: z.array(z.object({ userId: z.uuid(), name: z.string() })),
});
export type ProList = z.infer<typeof proListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['pro-cases'];
const ORGANISATION = '/v1/organisations/{organisationId}';
const CASE = `${ORGANISATION}/pro-cases/{caseId}`;
const ITEM = `${CASE}/items/{itemId}`;

const renewal = (operationId: string, path: string, what: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path,
    summary: `Upload the renewed ${what} for a paper the case names (Idempotency-Key required)`,
    tags,
    responses: {
      201: { description: 'A draft on the case, for HR to submit.', schema: proCaseItemSchema },
      404: problem('No such case or paper, or the caller may not know of it.'),
      422: problem(
        'PRO_CASE_STATE_INVALID, DOCUMENT_STATE_INVALID, DOCUMENT_TYPE_NOT_APPLICABLE or REFERENCE_INVALID.',
      ),
    },
  });

export const proCaseWorkRoutes = {
  renewPerson: renewal('renewPersonDocumentForProCase', `${ITEM}/person-renewal`, "person's paper"),
  renewCompany: renewal(
    'renewCompanyDocumentForProCase',
    `${ITEM}/company-renewal`,
    'company paper',
  ),
  removeItem: defineRoute({
    operationId: 'removeProCaseItem',
    method: 'post',
    path: `${ITEM}/removal`,
    summary: 'Take a paper off a live case, with a reason (If-Match and Idempotency-Key required)',
    tags,
    responses: {
      200: { description: 'The case.', schema: proCaseSchema },
      404: problem('No such case or paper.'),
      409: problem('STALE_VERSION.'),
      422: problem('PRO_CASE_STATE_INVALID: a closed case, a renewal, or the last paper.'),
      428: problem('PRECONDITION_REQUIRED.'),
    },
  }),
  listPros: defineRoute({
    operationId: 'listCompanyPros',
    method: 'get',
    path: `${ORGANISATION}/pros`,
    summary: 'The people of the company who hold the PRO role',
    tags,
    responses: { 200: { description: 'The PROs.', schema: proListSchema } },
  }),
  assign: defineRoute({
    operationId: 'assignProCase',
    method: 'post',
    path: `${CASE}/assignee`,
    summary:
      'Hand a live case to a PRO, or back to the pool (If-Match and Idempotency-Key required)',
    tags,
    responses: {
      200: { description: 'The case.', schema: proCaseSchema },
      404: problem('No such case.'),
      409: problem('STALE_VERSION.'),
      422: problem('PRO_CASE_STATE_INVALID or PRO_ROLE_REQUIRED.'),
      428: problem('PRECONDITION_REQUIRED.'),
    },
  }),
};

/** The files of a paper, reached through the case that names it. */
export const proCaseScanRoutes = scanRoutes(ITEM, 'ProCaseItem', 'a paper of a PRO case');

export const PRO_CASE_WORK_ROUTES: readonly RouteContract[] = [
  ...Object.values(proCaseWorkRoutes),
  ...Object.values(proCaseScanRoutes),
];
