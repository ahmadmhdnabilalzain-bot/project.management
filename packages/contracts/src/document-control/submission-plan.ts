/**
 * The submission schedule (docs/design/specified-against-submitted.md section 3.1): what the main
 * contractor plans to submit, and by when at the latest.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { SUBMITTAL_KINDS } from './submittals.js';

export const SUBMISSION_PLAN_STATUSES = ['planned', 'withdrawn'] as const;
/** Derived, never stored. `null` while nothing is due yet. */
export const SUBMISSION_PROGRESS = ['submitted', 'due_soon', 'late'] as const;
export type SubmissionProgress = (typeof SUBMISSION_PROGRESS)[number];
export const MAX_SUBMISSION_PLAN_FILE = 500_000;
export const MAX_SUBMISSION_PLAN_ROWS = 2000;

const title = moneyFreeText(z.string().trim().min(1).max(300));

const fields = {
  kind: z.enum(SUBMITTAL_KINDS),
  titleEn: title,
  titleAr: title,
  systemId: z.uuid().nullable().default(null),
  subcontractorOrgId: z.uuid().nullable().default(null),
  plannedSubmitDate: z.iso.date(),
  /** Calendar days for one review; the default of the kind when left out. */
  reviewDays: z.number().int().min(1).max(90).optional(),
  leadTimeDays: z.number().int().min(0).max(730).default(0),
  requiredOnSiteDate: z.iso.date().nullable().default(null),
};

export const createSubmissionPlanItemSchema = z.strictObject(fields);
export type CreateSubmissionPlanItem = z.infer<typeof createSubmissionPlanItemSchema>;

/** A change says the whole row. `submittalId` links the submittal that carries it out. */
export const saveSubmissionPlanItemSchema = z.strictObject({
  ...fields,
  submittalId: z.uuid().nullable().default(null),
});
export type SaveSubmissionPlanItem = z.infer<typeof saveSubmissionPlanItemSchema>;

export const importSubmissionPlanSchema = z.strictObject({
  csv: z.string().min(1).max(MAX_SUBMISSION_PLAN_FILE),
});
export type ImportSubmissionPlan = z.infer<typeof importSubmissionPlanSchema>;

export const submissionPlanItemSchema = z.object({
  id: z.uuid(),
  kind: z.enum(SUBMITTAL_KINDS),
  titleEn: z.string(),
  titleAr: z.string(),
  systemId: z.uuid().nullable(),
  systemCode: z.string().nullable(),
  responsibleOrgId: z.uuid(),
  responsibleName: z.string(),
  subcontractorOrgId: z.uuid().nullable(),
  subcontractorName: z.string().nullable(),
  plannedSubmitDate: z.iso.date(),
  reviewDays: z.number().int(),
  leadTimeDays: z.number().int(),
  requiredOnSiteDate: z.iso.date().nullable(),
  /** Required on site, less lead time, less two reviews. */
  latestSubmitDate: z.iso.date().nullable(),
  /** The plan is later than the latest date. */
  plannedTooLate: z.boolean(),
  submittalId: z.uuid().nullable(),
  status: z.enum(SUBMISSION_PLAN_STATUSES),
  progress: z.enum(SUBMISSION_PROGRESS).nullable(),
  /** Whether the reader may change this row. */
  mayEdit: z.boolean(),
  rowVersion: z.number().int(),
});
export type SubmissionPlanItem = z.infer<typeof submissionPlanItemSchema>;

export const submissionPlanSchema = z.object({
  data: z.array(submissionPlanItemSchema),
  mayAdd: z.boolean(),
});
export type SubmissionPlan = z.infer<typeof submissionPlanSchema>;

/** What the form of the contractor may name. */
export const submissionPlanChoicesSchema = z.object({
  systems: z.array(z.object({ id: z.uuid(), code: z.string() })),
  subcontractors: z.array(z.object({ organisationId: z.uuid(), name: z.string() })),
});
export type SubmissionPlanChoices = z.infer<typeof submissionPlanChoicesSchema>;

export const submissionPlanImportSchema = z.object({
  added: z.number().int(),
  ignoredColumns: z.array(z.string()),
});
export type SubmissionPlanImport = z.infer<typeof submissionPlanImportSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const base = '/v1/projects/{projectId}/submission-plan';
const tags = ['document-control'];
const refused = {
  401: problem('No valid session'),
  403: problem('Not allowed'),
  404: problem('Not found'),
};
const written = {
  400: problem('Invalid row'),
  409: problem('Planned already, or changed since it was read'),
  422: problem('REFERENCE_INVALID or MONEY_IN_TEXT'),
  ...refused,
};

export const listSubmissionPlanRoute = defineRoute({
  operationId: 'listSubmissionPlan',
  method: 'get',
  path: base,
  summary: 'The submission schedule: a contractor reads its own rows, the others read all.',
  tags,
  responses: { 200: { description: 'The schedule', schema: submissionPlanSchema }, ...refused },
});

export const getSubmissionPlanChoicesRoute = defineRoute({
  operationId: 'getSubmissionPlanChoices',
  method: 'get',
  path: `${base}/choices`,
  summary: 'The systems and subcontractors a planned submission may name.',
  tags,
  responses: { 200: { description: 'The choices', schema: submissionPlanChoicesSchema }, ...refused },
});

export const createSubmissionPlanItemRoute = defineRoute({
  operationId: 'createSubmissionPlanItem',
  method: 'post',
  path: base,
  summary: 'Plan one submission.',
  tags,
  responses: { 201: { description: 'The row', schema: submissionPlanItemSchema }, ...written },
});

export const saveSubmissionPlanItemRoute = defineRoute({
  operationId: 'saveSubmissionPlanItem',
  method: 'put',
  path: `${base}/{itemId}`,
  summary: 'Change one planned submission, or link the submittal that carries it out.',
  tags,
  responses: {
    200: { description: 'The row', schema: submissionPlanItemSchema },
    428: problem('If-Match is required'),
    ...written,
  },
});

export const withdrawSubmissionPlanItemRoute = defineRoute({
  operationId: 'withdrawSubmissionPlanItem',
  method: 'post',
  path: `${base}/{itemId}/withdraw`,
  summary: 'Take one planned submission out of the schedule. The row stays.',
  tags,
  responses: {
    200: { description: 'The row', schema: submissionPlanItemSchema },
    428: problem('If-Match is required'),
    ...written,
  },
});

export const importSubmissionPlanRoute = defineRoute({
  operationId: 'importSubmissionPlan',
  method: 'post',
  path: `${base}/import`,
  summary: 'Add planned submissions from a CSV file, all or nothing.',
  tags,
  responses: {
    200: { description: 'What was added', schema: submissionPlanImportSchema },
    ...written,
  },
});
