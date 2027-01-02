import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { decisionSignatureSchema, sha256Schema } from '../signatures/decision-signature.js';
import { signatureChallengeResponseSchema } from '../signatures/signing.js';

/**
 * Filling in a form of a project (design forms-builder §4.2, slice M18-3a). A submission pins the
 * form version it was started on. A draft changes; a submitted revision never does, and a
 * correction is the next revision.
 */

export const FORM_SUBMISSION_STATUSES = ['draft', 'submitted'] as const;
export type FormSubmissionStatus = (typeof FORM_SUBMISSION_STATUSES)[number];

export const FORM_SUBMISSION_LIMITS = {
  /** The largest stored answer document, in bytes. */
  valuesBytes: 262_144,
  reason: 1000,
  page: 100,
} as const;

const instant = z.iso.datetime();
const bilingual = z.object({ en: z.string(), ar: z.string() });

/** The answers keyed by field key. The form engine, not this schema, decides what is valid. */
const values = z.record(z.string(), z.unknown());

export const createFormSubmissionRequestSchema = z.strictObject({
  versionId: z.uuid(),
  values: values.default({}),
});
export type CreateFormSubmissionRequest = z.infer<typeof createFormSubmissionRequestSchema>;

export const saveFormValuesRequestSchema = z.strictObject({ values });
export type SaveFormValuesRequest = z.infer<typeof saveFormValuesRequestSchema>;

export const submitFormRequestSchema = z.strictObject({
  /** Present exactly when the form has a signature field. */
  signature: decisionSignatureSchema.optional(),
});
export type SubmitFormRequest = z.infer<typeof submitFormRequestSchema>;

export const correctFormRequestSchema = z.strictObject({
  reason: z.string().trim().min(1).max(FORM_SUBMISSION_LIMITS.reason),
});
export type CorrectFormRequest = z.infer<typeof correctFormRequestSchema>;

export const listFormSubmissionsQuerySchema = z.strictObject({
  status: z.enum(FORM_SUBMISSION_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(FORM_SUBMISSION_LIMITS.page).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListFormSubmissionsQuery = z.infer<typeof listFormSubmissionsQuerySchema>;

export const formSubmissionSummarySchema = z.object({
  id: z.uuid(),
  /** Taken when the form is started, so that a signature can name it. */
  ref: z.string(),
  status: z.enum(FORM_SUBMISSION_STATUSES),
  definitionId: z.uuid(),
  versionId: z.uuid(),
  versionNumber: z.number().int(),
  formKey: z.string(),
  formKind: z.string(),
  title: bilingual,
  /** The number of the latest submitted revision; 0 before the first. */
  revisionNo: z.number().int(),
  ownerOrgId: z.uuid(),
  locationNodeId: z.uuid().nullable(),
  createdAt: instant,
  submittedAt: instant.nullable(),
  rowVersion: z.number().int(),
});
export type FormSubmissionSummary = z.infer<typeof formSubmissionSummarySchema>;

export const formSubmissionListSchema = z.object({
  items: z.array(formSubmissionSummarySchema),
  nextCursor: z.string().nullable(),
});
export type FormSubmissionList = z.infer<typeof formSubmissionListSchema>;

export const formSubmissionRevisionSchema = z.object({
  revisionNo: z.number().int(),
  submittedAt: instant,
  submittedByUserId: z.uuid(),
  /** Who submitted, as a reader names them; null when the account is gone. */
  signer: z
    .object({ name: z.string(), companyEn: z.string(), companyAr: z.string().nullable() })
    .nullable(),
  /** Why this revision replaces the one before; null on the first. */
  correctionReason: z.string().nullable(),
  values,
  sha256: sha256Schema,
  signatureEventId: z.uuid().nullable(),
});
export type FormSubmissionRevision = z.infer<typeof formSubmissionRevisionSchema>;

/** A place of the project, as a form's location field offers and shows it. */
export const formPlaceSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
});
export type FormPlace = z.infer<typeof formPlaceSchema>;

export const formSubmissionDetailSchema = formSubmissionSummarySchema.extend({
  /** The pinned version's definition document, which a client renders. */
  document: z.record(z.string(), z.unknown()),
  /** The draft's answers, or those of the latest revision once submitted. */
  values,
  /** The places the form names and, while it is open, the first that can be chosen. */
  places: z.array(formPlaceSchema),
  /** There are places beyond these: `searchFormPlaces` finds them. */
  morePlaces: z.boolean(),
  revisions: z.array(formSubmissionRevisionSchema),
  /** Whether the caller may change, submit or correct it. */
  isMine: z.boolean(),
});
export type FormSubmissionDetail = z.infer<typeof formSubmissionDetailSchema>;

export const searchFormPlacesQuerySchema = z.strictObject({
  /** Part of a code or of a name, in either language. */
  q: z.string().trim().max(80).optional(),
  /** A place chosen in the form and perhaps not saved: answered whatever `q` says. */
  selected: z.uuid().optional(),
});
export type SearchFormPlacesQuery = z.infer<typeof searchFormPlacesQuerySchema>;

export const formPlaceListSchema = z.object({
  /** The places that match, in tree order. */
  items: z.array(formPlaceSchema),
  /** The one `selected` names, whether or not it matches; null if none may be chosen. */
  selected: formPlaceSchema.nullable(),
  /** Others match too: a longer search narrows them. */
  more: z.boolean(),
});
export type FormPlaceList = z.infer<typeof formPlaceListSchema>;

export const formChoiceListSchema = z.object({
  items: z.array(
    z.object({
      versionId: z.uuid(),
      definitionId: z.uuid(),
      key: z.string(),
      kind: z.string(),
      number: z.number().int(),
      title: bilingual,
      needsSignature: z.boolean(),
    }),
  ),
});
export type FormChoiceList = z.infer<typeof formChoiceListSchema>;

/** What the signer of a form is shown: no outcome and no comment, because nothing is decided. */
export const formSignatureChallengeResponseSchema = signatureChallengeResponseSchema.omit({
  outcome: true,
  comment: true,
  resubmissionDueOn: true,
});
export type FormSignatureChallengeResponse = z.infer<typeof formSignatureChallengeResponseSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const PROJECT = '/v1/projects/{projectId}';
const BASE = `${PROJECT}/form-submissions`;
const ONE = `${BASE}/{submissionId}`;
const tags = ['forms'];
const hidden = problem('Missing, or not one of the caller’s company');
const written = {
  200: { description: 'The form after the change', schema: formSubmissionDetailSchema },
  400: problem('Invalid request, or answers the form refuses'),
  403: problem('Not allowed'),
  404: hidden,
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('The state, the version or a reference does not allow it'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const listFormChoicesRoute = defineRoute({
  operationId: 'listFormChoices',
  method: 'get',
  path: `${PROJECT}/form-choices`,
  summary: 'The forms the caller may start on this project.',
  tags,
  responses: {
    200: { description: 'The forms', schema: formChoiceListSchema },
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const listFormSubmissionsRoute = defineRoute({
  operationId: 'listFormSubmissions',
  method: 'get',
  path: BASE,
  summary: 'Filled-in forms the caller may see, newest first.',
  tags,
  responses: {
    200: { description: 'The forms', schema: formSubmissionListSchema },
    400: problem('Invalid query'),
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const getFormSubmissionRoute = defineRoute({
  operationId: 'getFormSubmission',
  method: 'get',
  path: ONE,
  summary: 'One filled-in form with its revisions.',
  tags,
  responses: {
    200: { description: 'The form', schema: formSubmissionDetailSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const searchFormPlacesRoute = defineRoute({
  operationId: 'searchFormPlaces',
  method: 'get',
  path: `${ONE}/places`,
  summary: 'Places the caller may choose in this open form, by code or name.',
  tags,
  request: { query: searchFormPlacesQuerySchema },
  responses: {
    200: { description: 'The places', schema: formPlaceListSchema },
    400: problem('Invalid query'),
    403: problem('Not allowed'),
    404: hidden,
    422: written[422],
  },
});

export const createFormSubmissionRoute = defineRoute({
  operationId: 'createFormSubmission',
  method: 'post',
  path: BASE,
  summary: 'Start filling in a form. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The draft', schema: formSubmissionDetailSchema },
    400: written[400],
    403: written[403],
    404: hidden,
    409: written[409],
    422: written[422],
    428: written[428],
  },
});

export const saveFormValuesRoute = defineRoute({
  operationId: 'saveFormValues',
  method: 'put',
  path: `${ONE}/values`,
  summary: 'Save the draft’s answers as a whole. Needs `If-Match`.',
  tags,
  responses: written,
});

export const createFormSignatureChallengeRoute = defineRoute({
  operationId: 'createFormSignatureChallenge',
  method: 'post',
  path: `${ONE}/signature-challenges`,
  summary: 'Fix what is about to be signed when submitting. Needs `If-Match`.',
  tags,
  responses: {
    201: {
      description: 'What the signer is shown.',
      schema: formSignatureChallengeResponseSchema,
    },
    400: written[400],
    401: problem('A fresh sign-in is needed'),
    403: written[403],
    404: hidden,
    409: written[409],
    422: written[422],
    428: written[428],
    429: problem('Too many signing requests in a minute; see Retry-After'),
    503: problem('Signing is not fully connected on this installation'),
  },
});

export const submitFormRoute = defineRoute({
  operationId: 'submitForm',
  method: 'post',
  path: `${ONE}/submit`,
  summary: 'Submit, and sign where the form asks. Needs `If-Match` and `Idempotency-Key`.',
  tags,
  responses: {
    ...written,
    401: problem('A fresh sign-in is needed'),
    503: problem('Signing is not fully connected on this installation'),
  },
});

export const correctFormRoute = defineRoute({
  operationId: 'correctForm',
  method: 'post',
  path: `${ONE}/correct`,
  summary: 'Open the next revision of a submitted form. Needs `If-Match` and `Idempotency-Key`.',
  tags,
  responses: written,
});

export const dropFormCorrectionRoute = defineRoute({
  operationId: 'dropFormCorrection',
  method: 'post',
  path: `${ONE}/drop-correction`,
  summary:
    'Give up an opened correction; what was signed stands. Needs `If-Match` and `Idempotency-Key`.',
  tags,
  responses: written,
});

export const FORM_SUBMISSION_ROUTES = [
  listFormChoicesRoute,
  listFormSubmissionsRoute,
  getFormSubmissionRoute,
  searchFormPlacesRoute,
  createFormSubmissionRoute,
  saveFormValuesRoute,
  createFormSignatureChallengeRoute,
  submitFormRoute,
  correctFormRoute,
  dropFormCorrectionRoute,
] as const;
