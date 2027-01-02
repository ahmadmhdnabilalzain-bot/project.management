import { namedWorkPackageSchema } from './submittal-work-packages.js';
import { z } from 'zod';
import { clarificationTextSchema } from '../workflow/decision.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { SIGNATURE_VERDICTS } from '../signatures/verdict.js';
import { moneyFreeText } from '../money-guard/zod.js';
import { typedLine } from '../typed-line.js';
import { typedTitle } from '../typed-text.js';
import { WORKFLOW_STEP_STATUSES } from '../workflow/vocabulary.js';

/**
 * Submittals as a client reads and writes them (design 02 §2.4.1, §3.3, §5). A decision on a
 * review step is not here: it is the engine's `decideWorkflowStepRoute`, which the screen calls
 * with the step's `stepId` and `rowVersion`. Files are the attachment routes, with the record type
 * `submittal_revision` and the revision's id.
 */
export const SUBMITTAL_KINDS = ['mas', 'shop_drawing'] as const;
export type SubmittalKind = (typeof SUBMITTAL_KINDS)[number];

export const SUBMITTAL_FILE_ROLES = [
  'primary',
  'datasheet',
  'compliance_statement',
  'test_report',
  'sample_photo',
  'supporting',
] as const;
export type SubmittalFileRole = (typeof SUBMITTAL_FILE_ROLES)[number];

/** `returned` (code C) and `rejected` (code D) are both "sent back": open for a new revision. */
export const SUBMITTAL_STATES = [
  'draft',
  'submitted',
  'in_review',
  'returned',
  'rejected',
  'approved',
  'approved_with_comments',
  'withdrawn',
] as const;
export type SubmittalState = (typeof SUBMITTAL_STATES)[number];

/** What the caller may do with a record now. The screen offers these and guesses nothing. */
export const SUBMITTAL_ACTIONS = ['edit', 'submit', 'recall', 'withdraw', 'startRevision'] as const;
export type SubmittalAction = (typeof SUBMITTAL_ACTIONS)[number];

export const SUBMITTAL_OUTCOMES = [
  'approved',
  'approved_with_comments',
  'revise_and_resubmit',
  'rejected',
] as const;
export type SubmittalOutcome = (typeof SUBMITTAL_OUTCOMES)[number];

export const DEFAULT_SUBMITTAL_OUTCOME_CODES: Readonly<Record<SubmittalOutcome, string>> = {
  approved: 'A',
  approved_with_comments: 'B',
  revise_and_resubmit: 'C',
  rejected: 'D',
};

/** The review code a person reads (A to D by default; a project may relabel). */
export const outcomeCodeSchema = z.string().regex(/^[A-Z0-9]{1,3}$/);

export const DEFAULT_SUBMITTAL_LIST_LIMIT = 50;
export const MAX_SUBMITTAL_LIST_LIMIT = 200;

const editableFields = {
  titleEn: moneyFreeText(typedTitle(200)),
  titleAr: moneyFreeText(typedTitle(200)),
  disciplineCode: z.string().regex(/^[A-Z0-9]{1,10}$/),
  wbsNodeId: z.uuid(),
  locationNodeId: z.uuid(),
  specSection: typedLine(60),
  countryOfOrigin: z.string().regex(/^[A-Z]{2}$/),
  drawingRef: typedLine(100),
  subcontractorOrganisationId: z.uuid(),
};

/** `{ field: schema }` with every field optional, and also clearable when `nullable`. */
function optionalShape<S extends Record<string, z.ZodType>>(shape: S) {
  return Object.fromEntries(
    Object.entries(shape).map(([key, schema]) => [key, schema.optional()]),
  ) as { [K in keyof S]: z.ZodOptional<S[K]> };
}

function clearableShape<S extends Record<string, z.ZodType>>(shape: S) {
  return Object.fromEntries(
    Object.entries(shape).map(([key, schema]) => [key, schema.nullable().optional()]),
  ) as { [K in keyof S]: z.ZodOptional<z.ZodNullable<S[K]>> };
}

export const createSubmittalRequestSchema = z
  .strictObject({ kind: z.enum(SUBMITTAL_KINDS), ...optionalShape(editableFields) })
  .refine((body) => body.titleEn !== undefined || body.titleAr !== undefined, {
    error: 'A title in English or Arabic is required.',
    path: ['titleEn'],
  });
export type CreateSubmittalRequest = z.infer<typeof createSubmittalRequestSchema>;

export const updateSubmittalRequestSchema = z
  .strictObject(clearableShape(editableFields))
  .refine((body) => Object.keys(body).length > 0, { error: 'Send at least one field.' });
export type UpdateSubmittalRequest = z.infer<typeof updateSubmittalRequestSchema>;

/** Submit, recall, withdraw and start a revision take no input: `If-Match` names what was read. */
export const submittalCommandRequestSchema = z.strictObject({});

/** `filter[<field>]=a,b` means any of them (`docs/api/conventions.md` section 3). */
const anyOf = <T extends z.ZodType<unknown, string>>(value: T) =>
  z
    .string()
    .max(500)
    .transform((text) => text.split(','))
    .pipe(z.array(value).min(1).max(50));

export const listSubmittalsQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_SUBMITTAL_LIST_LIMIT)
    .default(DEFAULT_SUBMITTAL_LIST_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  /** Part of the reference or of either title. Results stay newest first. */
  q: z.string().trim().min(2).max(100).optional(),
  'filter[kind]': anyOf(z.enum(SUBMITTAL_KINDS)).optional(),
  'filter[state]': anyOf(z.enum(SUBMITTAL_STATES)).optional(),
  'filter[disciplineCode]': anyOf(editableFields.disciplineCode).optional(),
  /** `me`: a step of the caller's company is open. The register's "what waits for us". */
  'filter[waitingOn]': z.literal('me').optional(),
  /** `late`: still in review after the day it was due. */
  'filter[review]': z.literal('late').optional(),
});
export type ListSubmittalsQuery = z.infer<typeof listSubmittalsQuerySchema>;

/** One step of the current round. It names a company and never a person. */
export const submittalReviewStepSchema = z.object({
  stepId: z.uuid(),
  stepKey: z.string(),
  stageIndex: z.number().int(),
  status: z.enum(WORKFLOW_STEP_STATUSES),
  organisationId: z.uuid().nullable(),
  organisationName: z.string().nullable(),
  outcome: z.enum(SUBMITTAL_OUTCOMES).nullable(),
  outcomeCode: outcomeCodeSchema.nullable(),
  /** When it began waiting for that company. */
  openedAt: z.iso.datetime().nullable(),
  dueAt: z.iso.datetime().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  /** A decision on this step is refused unless the same request signs it. */
  signatureRequired: z.boolean(),
  /** `If-Match` of the decision. */
  rowVersion: z.number().int(),
  /** Set while a question waits for the submitter's answer; the step's clock stands. */
  awaitingSince: z.iso.datetime().nullable(),
  /** The caller may put a question to the submitter now. */
  mayAsk: z.boolean(),
  /** The caller may answer the waiting question now. */
  mayAnswer: z.boolean(),
  /** The outcomes the caller may record on this step now; empty when they may not decide it. */
  choices: z.array(
    z.object({
      outcome: z.enum(SUBMITTAL_OUTCOMES),
      outcomeCode: outcomeCodeSchema,
      commentRequired: z.boolean(),
    }),
  ),
});
export type SubmittalReviewStep = z.infer<typeof submittalReviewStepSchema>;

/**
 * One submittal as this caller sees it. `state`, `outcome`, `revisionNo`, `rowVersion`,
 * `updatedAt`, `actions` and every revision field follow the latest revision the caller's company
 * may read. A company that may not see a newer draft learns nothing of it: its answer does not
 * change by a byte when one is started or edited.
 */
export const submittalSchema = z.object({
  id: z.uuid(),
  /** Null until the first submit. */
  ref: z.string().nullable(),
  kind: z.enum(SUBMITTAL_KINDS),
  state: z.enum(SUBMITTAL_STATES),
  /** True only when the chain closed with an approval. */
  workMayProceed: z.boolean(),
  outcome: z.enum(SUBMITTAL_OUTCOMES).nullable(),
  outcomeCode: outcomeCodeSchema.nullable(),
  /** The latest revision the caller may read; a newer draft of another company is not shown. */
  revisionId: z.uuid(),
  revisionNo: z.number().int(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  specSection: z.string().nullable(),
  countryOfOrigin: z.string().nullable(),
  drawingRef: z.string().nullable(),
  disciplineCode: z.string().nullable(),
  wbsNodeId: z.uuid().nullable(),
  locationNodeId: z.uuid().nullable(),
  subcontractorOrganisationId: z.uuid().nullable(),
  ownerOrganisationId: z.uuid(),
  ownerOrganisationName: z.string(),
  /** Set only for the company that holds the submittal. */
  handlerUserId: z.uuid().nullable(),
  reviewDueOn: z.iso.date().nullable(),
  resubmissionDueOn: z.iso.date().nullable(),
  reviewSteps: z.array(submittalReviewStepSchema),
  actions: z.array(z.enum(SUBMITTAL_ACTIONS)),
  rowVersion: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type SubmittalResponse = z.infer<typeof submittalSchema>;

export const submittalRevisionSchema = z.object({
  id: z.uuid(),
  revisionNo: z.number().int(),
  /** Each revision keeps the state it reached; the submittal shows the latest one you may read. */
  state: z.enum(SUBMITTAL_STATES),
  outcome: z.enum(SUBMITTAL_OUTCOMES).nullable(),
  outcomeCode: outcomeCodeSchema.nullable(),
  submittedAt: z.iso.datetime().nullable(),
  /** The last day of the review, a date in the UAE. Fixed when the revision was sent. */
  reviewDueOn: z.iso.date().nullable(),
  /** The date, in the UAE, by which a sent-back revision has to come again. */
  resubmissionDueOn: z.iso.date().nullable(),
});
export type SubmittalRevision = z.infer<typeof submittalRevisionSchema>;

export const SUBMITTAL_COPY_STATES = ['not_needed', 'pending', 'ready', 'refused'] as const;
export type SubmittalCopyState = (typeof SUBMITTAL_COPY_STATES)[number];

/** What one file of a revision is. The file itself is an attachment of the revision. */
export const submittalFileSchema = z.object({
  attachmentId: z.uuid(),
  role: z.enum(SUBMITTAL_FILE_ROLES),
  /**
   * The copy a reviewer reads, stamps and signs: a PDF has one made after it passes its check,
   * and it cannot be sent before. Anything else needs none.
   */
  copyState: z.enum(SUBMITTAL_COPY_STATES),
  /** Why no copy can be made. Only the company that uploaded the file reads it. */
  copyFailureCode: z.string().nullable(),
  /** Only for the drawing under review when it was uploaded as a drawing file (DXF). */
  drawing: z
    .object({
      status: z.enum(['preparing', 'ready', 'failed']),
      /** Why no PDF could be made. Only the company that uploaded the file reads it. */
      failureCode: z.string().nullable(),
      /** What could not be drawn as it was. */
      problems: z.array(z.object({ kind: z.string(), name: z.string(), count: z.int() })),
      /** A page was fitted to its paper, so it is not to scale. */
      fitted: z.boolean(),
      /** When the company compared the PDF with its drawing; needed before it is sent. */
      confirmedAt: z.string().nullable(),
      /** The PDF, to read and to draw on. */
      pdfAttachmentId: z.uuid().nullable(),
      mayConfirm: z.boolean(),
      /** Whether the reader may download the CAD file itself. */
      mayDownloadSource: z.boolean(),
    })
    .optional(),
});
export type SubmittalFile = z.infer<typeof submittalFileSchema>;

export const setSubmittalFileRequestSchema = z.strictObject({
  role: z.enum(SUBMITTAL_FILE_ROLES),
});
export type SetSubmittalFileRequest = z.infer<typeof setSubmittalFileRequestSchema>;

/** Whether a generated document is there: still being made, ready to download, or given up. */
export const SUBMITTAL_DOCUMENT_STATES = ['preparing', 'ready', 'failed'] as const;
export type SubmittalDocumentState = (typeof SUBMITTAL_DOCUMENT_STATES)[number];

/**
 * The review sheet of one decision. It is listed only for who may read that step's result, and
 * its file is downloaded like any other file of the record.
 */
export const submittalReviewSheetSchema = z.object({
  revisionId: z.uuid(),
  revisionNo: z.number().int(),
  stepId: z.uuid(),
  /** The company that decided. */
  organisationId: z.uuid(),
  organisationName: z.string(),
  state: z.enum(SUBMITTAL_DOCUMENT_STATES),
  /** Still being prepared after longer than it should take: it may be asked for again. */
  isLate: z.literal(true).optional(),
  /** Set when `state` is `ready`. */
  file: z.object({ attachmentId: z.uuid(), filename: z.string() }).nullable(),
});
export type SubmittalReviewSheet = z.infer<typeof submittalReviewSheetSchema>;

/**
 * A reviewed drawing with the review stamp of one decision on it. The upload and the copy that was
 * reviewed stay as they were. Listed and downloaded as the sheet of that decision is.
 */
export const submittalStampedFileSchema = submittalReviewSheetSchema.extend({
  /** The uploaded file of the revision that the stamp is drawn on. */
  sourceAttachmentId: z.uuid(),
});
export type SubmittalStampedFile = z.infer<typeof submittalStampedFileSchema>;

/** One submittal with the revisions the caller's company may see, newest first. */
/** A reviewer's question and its answer, told to the asking and the submitting company alone. */
export const submittalClarificationSchema = z.object({
  askedAt: z.iso.datetime(),
  question: z.string(),
  answeredAt: z.iso.datetime().nullable(),
  answer: z.string().nullable(),
});
export type SubmittalClarification = z.infer<typeof submittalClarificationSchema>;

/** A step with its words: on one submittal or revision, never on a register page. */
const detailedReviewStepSchema = submittalReviewStepSchema.extend({
  comment: z.string().nullable(),
  clarifications: z.array(submittalClarificationSchema),
});

export const answerSubmittalClarificationSchema = z.strictObject({
  stepId: z.uuid(),
  // Between two companies: no amount travels here (money wall, RULINGS).
  answer: moneyFreeText(clarificationTextSchema),
});

export const SUBMITTAL_REVIEW_STEPS = ['contractorCheck', 'consultantReview'] as const;
export const SUBMITTAL_REVIEW_DAYS_MAX = 90;
export const SUBMITTAL_QUESTIONS_MAX = 3;

/**
 * What a project may set in its review chain. Who decides, with which permission and signature, is
 * the module's and is never sent. Days and questions are the consultant step's.
 */
export const publishSubmittalReviewChainSchema = z.strictObject({
  steps: z
    .array(
      z.strictObject({
        key: z.enum(SUBMITTAL_REVIEW_STEPS),
        dueDays: z.int().min(1).max(SUBMITTAL_REVIEW_DAYS_MAX).optional(),
        questions: z.int().min(0).max(SUBMITTAL_QUESTIONS_MAX).optional(),
      }),
    )
    .min(1)
    .refine(
      (steps) => new Set(steps.map((step) => step.key)).size === steps.length,
      'A step is listed once.',
    ),
});
export type PublishSubmittalReviewChain = z.infer<typeof publishSubmittalReviewChainSchema>;

export const submittalReviewChainVersionSchema = z.object({
  templateKey: z.string(),
  version: z.int().positive(),
});
export type SubmittalReviewChainVersion = z.infer<typeof submittalReviewChainVersionSchema>;

export const submittalDetailSchema = submittalSchema.extend({
  /** The work package of the revision shown, so that whoever reads the record sees its name. */
  workPackage: namedWorkPackageSchema.nullable(),
  /** The files of the revision shown, each with what it is. */
  files: z.array(submittalFileSchema),
  /** The date offered for sending it again if it is sent back today; null unless under review. */
  proposedResubmissionOn: z.iso.date().nullable(),
  revisions: z.array(submittalRevisionSchema),
  /** The sheets of every revision the caller may read, newest revision first. */
  reviewSheets: z.array(submittalReviewSheetSchema),
  stampedFiles: z.array(submittalStampedFileSchema),
  /**
   * With the words of each decision. An outcome, its letter and its comment are null for a company
   * outside the one that decides until the round has ended; a contractor's internal check, always.
   */
  reviewSteps: z.array(detailedReviewStepSchema),
});
export type SubmittalDetail = z.infer<typeof submittalDetailSchema>;

/**
 * One revision as it was sent and answered, for whoever was given it. Its `state` is its own, so a
 * later withdrawal of the submittal does not rewrite it. Its files are downloaded through the
 * attachment routes.
 */
export const submittalRevisionDetailSchema = submittalRevisionSchema.extend({
  submittalId: z.uuid(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  specSection: z.string().nullable(),
  countryOfOrigin: z.string().nullable(),
  drawingRef: z.string().nullable(),
  disciplineCode: z.string().nullable(),
  wbsNodeId: z.uuid().nullable(),
  locationNodeId: z.uuid().nullable(),
  subcontractorOrganisationId: z.uuid().nullable(),
  files: z.array(submittalFileSchema),
  reviewSteps: z.array(detailedReviewStepSchema),
});
export type SubmittalRevisionDetail = z.infer<typeof submittalRevisionDetailSchema>;

export const submittalListSchema = z.object({
  data: z.array(submittalSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type SubmittalListResponse = z.infer<typeof submittalListSchema>;

/**
 * One signature on a submittal as another company may read it: who, in which role, for which
 * company, when and what (RULINGS §19), and whether the stored evidence still holds. No device,
 * network, session or login detail.
 */
export const submittalSignatureSchema = z.object({
  signatureId: z.uuid(),
  stepId: z.uuid(),
  revisionNo: z.number().int(),
  outcome: z.enum(SUBMITTAL_OUTCOMES),
  signerName: z.string().nullable(),
  roleKey: z.string(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  signedAt: z.iso.datetime(),
  verdict: z.enum(SIGNATURE_VERDICTS),
});
export type SubmittalSignature = z.infer<typeof submittalSignatureSchema>;

export const submittalSignatureListSchema = z.object({
  data: z.array(submittalSignatureSchema),
});
export type SubmittalSignatureList = z.infer<typeof submittalSignatureListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const COLLECTION = '/v1/projects/{projectId}/submittals';
const ITEM = `${COLLECTION}/{submittalId}`;
const tags = ['submittals'];
const forbidden = problem('Not allowed');
const hidden = problem('Missing, or not shared with the caller’s company');

export const answerSubmittalClarificationRoute = defineRoute({
  operationId: 'answerSubmittalClarification',
  method: 'post',
  path: `${ITEM}/clarification-answers`,
  summary: 'Answer the question on a review step and start its clock again',
  tags,
  responses: {
    200: { description: 'The submittal.', schema: submittalDetailSchema },
    400: problem('Not valid'),
    401: problem('No authenticated caller'),
    403: forbidden,
    404: hidden,
    409: problem('No question waits, or the same key is in progress'),
    422: problem('The key was reused'),
  },
});

export const publishSubmittalReviewChainRoute = defineRoute({
  operationId: 'publishSubmittalReviewChain',
  method: 'post',
  path: '/v1/projects/{projectId}/submittal-review-chain',
  summary: "Publish the project's review chain for the submittals sent from now on",
  tags,
  responses: {
    200: { description: 'The version published.', schema: submittalReviewChainVersionSchema },
    400: problem('Not valid'),
    401: problem('No authenticated caller'),
    403: forbidden,
    422: problem('A needed step is missing, or the key was reused'),
  },
});

export const createSubmittalRoute = defineRoute({
  operationId: 'createSubmittal',
  method: 'post',
  path: COLLECTION,
  summary: 'Create a draft submittal. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The draft', schema: submittalDetailSchema },
    400: problem('Invalid request or missing key'),
    403: forbidden,
    422: problem('A reference is not valid, or the text holds an amount'),
  },
});

export const listSubmittalsRoute = defineRoute({
  operationId: 'listSubmittals',
  method: 'get',
  path: COLLECTION,
  summary: 'The submittal register: what the caller’s company holds, newest first.',
  tags,
  responses: {
    200: { description: 'A page', schema: submittalListSchema },
    400: problem('Invalid query or cursor'),
    403: forbidden,
  },
});

export const getSubmittalRoute = defineRoute({
  operationId: 'getSubmittal',
  method: 'get',
  path: ITEM,
  summary: 'One submittal with its revisions. The `ETag` is its row version.',
  tags,
  responses: {
    200: { description: 'The submittal', schema: submittalDetailSchema },
    403: forbidden,
    404: hidden,
  },
});

export const listSubmittalSignaturesRoute = defineRoute({
  operationId: 'listSubmittalSignatures',
  method: 'get',
  path: `${ITEM}/signatures`,
  summary: 'The signatures on the reviews the caller may read, each checked now.',
  tags,
  responses: {
    200: { description: 'Oldest first', schema: submittalSignatureListSchema },
    403: forbidden,
    404: hidden,
  },
});

export const updateSubmittalRoute = defineRoute({
  operationId: 'updateSubmittal',
  method: 'patch',
  path: ITEM,
  summary: 'Change a draft. Needs `If-Match`; `null` clears a field.',
  tags,
  responses: {
    200: { description: 'The draft', schema: submittalDetailSchema },
    400: problem('Invalid request'),
    403: forbidden,
    404: hidden,
    409: problem('Changed by someone else'),
    422: problem('Not a draft, a reference is not valid, or the text holds an amount'),
    428: problem('`If-Match` is missing'),
  },
});

const FILE = `${ITEM}/files/{attachmentId}`;
const fileFailures = {
  400: problem('Invalid request'),
  403: forbidden,
  404: hidden,
  409: problem('Changed by someone else'),
  422: problem('Not a draft, or the file or its role does not fit this submittal'),
  428: problem('`If-Match` is missing'),
};

export const setSubmittalFileRoute = defineRoute({
  operationId: 'setSubmittalFile',
  method: 'put',
  path: FILE,
  summary: 'Say what an uploaded file of a draft is. Needs `If-Match` of the submittal.',
  tags,
  responses: {
    200: { description: 'The draft with the file named', schema: submittalDetailSchema },
    ...fileFailures,
  },
});

export const confirmSubmittalDrawingRoute = defineRoute({
  operationId: 'confirmSubmittalDrawing',
  method: 'put',
  path: `${FILE}/comparison`,
  summary:
    'Say that the PDF made of a drawing file was compared with it. Needs `If-Match` of the submittal.',
  tags,
  responses: {
    200: { description: 'The draft with the comparison noted', schema: submittalDetailSchema },
    ...fileFailures,
  },
});

export const removeSubmittalFileRoute = defineRoute({
  operationId: 'removeSubmittalFile',
  method: 'delete',
  path: FILE,
  summary: 'Take a file off a draft. The upload stays. Needs `If-Match` of the submittal.',
  tags,
  responses: {
    200: { description: 'The draft without the file’s role', schema: submittalDetailSchema },
    ...fileFailures,
  },
});

export const getSubmittalRevisionRoute = defineRoute({
  operationId: 'getSubmittalRevision',
  method: 'get',
  path: `${ITEM}/revisions/{revisionId}`,
  summary: 'One revision with its files, its decisions and their comments.',
  tags,
  responses: {
    200: { description: 'The revision', schema: submittalRevisionDetailSchema },
    403: forbidden,
    404: hidden,
  },
});

/** The four commands share their headers and their failures. */
const command = <const P extends string>(
  operationId: string,
  verb: P,
  summary: string,
  ok: { readonly status: 200 | 201; readonly description: string },
) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${ITEM}/${verb}`,
    summary: `${summary} Needs \`Idempotency-Key\` and \`If-Match\`.`,
    tags,
    responses: {
      [ok.status]: { description: ok.description, schema: submittalDetailSchema },
      400: problem('The request or a header is not valid'),
      403: forbidden,
      404: hidden,
      409: problem('Changed by someone else, or the same key is in progress'),
      422: problem(
        'The draft is incomplete (`errors[]` names every missing field), a file is not ready, or ' +
          'the state or the project stage refuses',
      ),
      428: problem('`If-Match` is missing'),
    },
  });

export const submitSubmittalRoute = command('submitSubmittal', 'submit', 'Send for review.', {
  status: 200,
  description: 'Sent; the first review step is open.',
});
export const recallSubmittalRoute = command(
  'recallSubmittal',
  'recall',
  'Take back before any decision.',
  { status: 200, description: 'Back with its author.' },
);
export const withdrawSubmittalRoute = command(
  'withdrawSubmittal',
  'withdraw',
  'Withdraw a draft or a submittal sent back.',
  { status: 200, description: 'Withdrawn.' },
);
export const startSubmittalRevisionRoute = command(
  'startSubmittalRevision',
  'revisions',
  'Start the next revision.',
  { status: 201, description: 'A new draft revision.' },
);

export const submittalDocumentsAskedSchema = z.object({
  /** How many documents of the step were failed or late, and are asked for again. */
  asked: z.number().int(),
});
export type SubmittalDocumentsAsked = z.infer<typeof submittalDocumentsAskedSchema>;

export const askForSubmittalDocumentsAgainRoute = defineRoute({
  operationId: 'askForSubmittalDocumentsAgain',
  method: 'post',
  path: `${ITEM}/steps/{stepId}/documents/ask-again`,
  summary:
    'Ask again for the documents of a decision that failed or are late, for whoever may read the ' +
    'result. Needs `Idempotency-Key`.',
  tags,
  responses: {
    202: { description: 'Asked for again', schema: submittalDocumentsAskedSchema },
    400: problem('The request or a header is not valid'),
    403: forbidden,
    404: hidden,
    409: problem('The same key is in progress'),
    422: problem('The documents were asked for too often'),
  },
});
