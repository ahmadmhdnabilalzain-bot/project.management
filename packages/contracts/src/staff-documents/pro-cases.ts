import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { page, paging } from './paging.js';

/**
 * The cases a company's PRO works: renewals and applications that head office files by hand
 * (staff documents design section 6). Nothing is sent to any authority.
 */

export const PRO_CASE_ACTIONS = [
  'renew_residence_visa',
  'renew_labour_card',
  'renew_emirates_id',
  'renew_health_insurance',
  'renew_medical_fitness',
  'renew_iloe',
  'renew_driving_licence',
  'renew_certificate',
  'renew_trade_licence',
  'renew_company_document',
  'renew_passport',
  /** Any other paper of a person that has no renewal of its own. */
  'renew_person_document',
  'new_application',
  'cancel_document',
  'correct_document',
  'other',
] as const;
export type ProCaseAction = (typeof PRO_CASE_ACTIONS)[number];

export const PRO_CASE_STATUSES = [
  'open',
  'in_progress',
  'submitted_to_authority',
  'blocked',
  'completed',
  'cancelled',
] as const;
export type ProCaseStatus = (typeof PRO_CASE_STATUSES)[number];

export const PRO_CASE_COMMANDS = [
  'start',
  'submit-to-authority',
  'block',
  'resume',
  'complete',
  'cancel',
] as const;
export type ProCaseCommand = (typeof PRO_CASE_COMMANDS)[number];

export const LIVE_PRO_CASE_STATUSES = [
  'open',
  'in_progress',
  'submitted_to_authority',
  'blocked',
] as const satisfies readonly ProCaseStatus[];

export interface ProCaseMove {
  /** Who may: the PRO working the case, or the company's people who asked for it. */
  readonly by: 'pro' | 'company';
  readonly from: readonly ProCaseStatus[];
  readonly to: ProCaseStatus;
  readonly needsNote?: true;
}

/** Which move is allowed from which state: the server enforces it, the screens offer it. */
export const PRO_CASE_MOVES: Readonly<Record<ProCaseCommand, ProCaseMove>> = {
  start: { by: 'pro', from: ['open'], to: 'in_progress' },
  'submit-to-authority': { by: 'pro', from: ['in_progress'], to: 'submitted_to_authority' },
  block: {
    by: 'pro',
    from: ['open', 'in_progress', 'submitted_to_authority'],
    to: 'blocked',
    needsNote: true,
  },
  resume: { by: 'pro', from: ['blocked'], to: 'in_progress' },
  complete: { by: 'pro', from: ['in_progress', 'submitted_to_authority'], to: 'completed' },
  cancel: { by: 'company', from: LIVE_PRO_CASE_STATUSES, to: 'cancelled', needsNote: true },
};

/** `note` is free text of the company: never an identity number. */
const note = z.string().trim().min(1).max(1000);

export const shareWithProSchema = z
  .strictObject({
    requestedAction: z.enum(PRO_CASE_ACTIONS).optional(),
    targetDate: z.iso.date().optional(),
    note: note.optional(),
  })
  // "Other" says nothing by itself, and such a case completes without a renewed paper.
  .refine((body) => body.requestedAction !== 'other' || body.note !== undefined, {
    path: ['note'],
    error: 'Say what is needed.',
  });
export type ShareWithPro = z.infer<typeof shareWithProSchema>;

export const proCaseCommandSchema = z.strictObject({ note: note.optional() });
export type ProCaseCommandBody = z.infer<typeof proCaseCommandSchema>;

export const proCaseParamSchema = z.uuid();
export const proCaseCommandParamSchema = z.enum(PRO_CASE_COMMANDS);

export const proCaseSchema = z.object({
  id: z.uuid(),
  subjectKind: z.enum(['person', 'company']),
  personId: z.uuid().nullable(),
  personName: z.string().nullable(),
  companyOrganisationId: z.uuid(),
  /** Names travel with the case: the PRO reads neither the company list nor the people. */
  companyName: z.string(),
  companyNameAr: z.string().nullable(),
  requestedAction: z.enum(PRO_CASE_ACTIONS),
  status: z.enum(PRO_CASE_STATUSES),
  targetDate: z.iso.date().nullable(),
  assignedProUserId: z.uuid().nullable(),
  assignedProName: z.string().nullable(),
  initiatedByUserId: z.uuid(),
  createdAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  rowVersion: z.number().int(),
});
export type ProCaseResponse = z.infer<typeof proCaseSchema>;

/** A paper the case names: what the PRO may read of it while the case is live. */
export const proCaseItemSchema = z.object({
  id: z.uuid(),
  role: z.enum(['subject', 'renewal']),
  documentId: z.uuid(),
  typeCode: z.string(),
  state: z.string(),
  /** The mask of a person's paper, or the reference number of a company's. Never a full number. */
  reference: z.string().nullable(),
  issueDate: z.iso.date().nullable(),
  expiryDate: z.iso.date().nullable(),
});
export type ProCaseItemResponse = z.infer<typeof proCaseItemSchema>;

export const proCaseDetailSchema = proCaseSchema.extend({
  /** Empty for a PRO once the case is closed: the access ends with it. */
  items: z.array(proCaseItemSchema),
  timeline: z.array(
    z.object({
      kind: z.string(),
      toStatus: z.enum(PRO_CASE_STATUSES).nullable(),
      /** The type of the paper the line is about, where it is about one. */
      paper: z.object({ nameEn: z.string(), nameAr: z.string() }).nullable(),
      actorUserId: z.uuid(),
      actorName: z.string(),
      note: z.string().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
export type ProCaseDetailResponse = z.infer<typeof proCaseDetailSchema>;

export const listProCasesQuerySchema = z.strictObject({
  ...paging,
  status: z.enum(PRO_CASE_STATUSES).optional(),
});
export type ListProCasesQuery = z.infer<typeof listProCasesQuerySchema>;

export const proCaseListSchema = z.object({ data: z.array(proCaseSchema), page });
export type ProCaseList = z.infer<typeof proCaseListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['pro-cases'];
const ORGANISATION = '/v1/organisations/{organisationId}';
const CASES = `${ORGANISATION}/pro-cases`;

const share = (operationId: string, path: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path,
    summary: `${summary} (Idempotency-Key required)`,
    tags,
    responses: {
      200: { description: 'Added to the open case of the same kind.', schema: proCaseSchema },
      201: { description: 'A new case.', schema: proCaseSchema },
      422: problem(
        'PRO_ROLE_REQUIRED, DOCUMENT_STATE_INVALID, DOCUMENT_TYPE_NOT_APPLICABLE or REFERENCE_INVALID.',
      ),
    },
  });

export const proCaseRoutes = {
  sharePersonDocument: share(
    'sharePersonDocumentWithPro',
    `${ORGANISATION}/people/{personId}/documents/{documentId}/share-with-pro`,
    "Ask the PRO to renew a person's document",
  ),
  shareCompanyDocument: share(
    'shareCompanyDocumentWithPro',
    `${ORGANISATION}/company-documents/{documentId}/share-with-pro`,
    'Ask the PRO to renew a company document',
  ),
  list: defineRoute({
    operationId: 'listProCases',
    method: 'get',
    path: CASES,
    summary: "The company's PRO cases, soonest target first (keyset pagination)",
    tags,
    responses: { 200: { description: 'A page.', schema: proCaseListSchema } },
  }),
  get: defineRoute({
    operationId: 'getProCase',
    method: 'get',
    path: `${CASES}/{caseId}`,
    summary: 'One case with the papers it names and its timeline',
    tags,
    responses: { 200: { description: 'The case.', schema: proCaseDetailSchema } },
  }),
  command: defineRoute({
    operationId: 'changeProCase',
    method: 'post',
    path: `${CASES}/{caseId}/commands/{command}`,
    summary: 'Move a case on (If-Match and Idempotency-Key required)',
    tags,
    responses: {
      200: { description: 'The case.', schema: proCaseSchema },
      409: problem('STALE_VERSION.'),
      422: problem('PRO_CASE_STATE_INVALID, PRO_RENEWAL_MISSING or REFERENCE_INVALID.'),
      428: problem('PRECONDITION_REQUIRED.'),
    },
  }),
};
