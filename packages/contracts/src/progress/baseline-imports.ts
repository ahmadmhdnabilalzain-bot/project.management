import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';

/**
 * The CSV import of a baseline programme and of its weekly curve (design
 * `live-progress-report.md` §3.1, §3.7). The file itself travels through the attachments of the
 * record type `baseline_import`.
 */
export const baselineImportKindSchema = z.enum(['programme', 'weekly']);

export const createBaselineImportSchema = z.strictObject({ kind: baselineImportKindSchema });
export type CreateBaselineImport = z.infer<typeof createBaselineImportSchema>;

export const validateBaselineImportSchema = z.strictObject({ attachmentId: z.uuid() });
export type ValidateBaselineImport = z.infer<typeof validateBaselineImportSchema>;

/** One fault of one cell. It never repeats the cell. */
export const importIssueSchema = z.object({
  /** The line of the file; 0 when the file as a whole is at fault. */
  line: z.number().int().min(0),
  column: z.string(),
  code: z.string(),
});

export const importReportSchema = z.object({
  rowCount: z.number().int().min(0),
  /** Columns of the file that nothing reads. */
  ignoredColumns: z.array(z.string()),
  /** At most 200. A commit needs none. */
  errors: z.array(importIssueSchema),
  warnings: z.array(importIssueSchema),
});
export type ImportReport = z.infer<typeof importReportSchema>;

export const baselineImportSchema = z.object({
  id: z.uuid(),
  kind: baselineImportKindSchema,
  status: z.enum(['awaiting_file', 'valid', 'invalid', 'committed']),
  report: importReportSchema.nullable(),
  /** The draft baseline the file was written into. */
  baselineId: z.uuid().nullable(),
  /** The draft weight set a programme file built. */
  weightSetId: z.uuid().nullable(),
  rowVersion: z.number().int().min(1),
});
export type BaselineImport = z.infer<typeof baselineImportSchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const problems = {
  400: problem('Bad body or header.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the import does not exist for the caller.'),
  409: problem('The same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the file; see `code`.'),
};

const BASE = '/v1/projects/{projectId}/baseline-imports';
const tags = ['progress'];
const stored = { description: 'The import.', schema: baselineImportSchema };

export const createBaselineImportRoute = defineRoute({
  operationId: 'createBaselineImport',
  method: 'post',
  path: BASE,
  summary: 'Open an import; its CSV file is then attached to it',
  tags,
  responses: { 201: stored, ...problems },
});

export const getBaselineImportRoute = defineRoute({
  operationId: 'getBaselineImport',
  method: 'get',
  path: `${BASE}/{importId}`,
  summary: 'An import and its report',
  tags,
  responses: { 200: stored, ...problems },
});

export const validateBaselineImportRoute = defineRoute({
  operationId: 'validateBaselineImport',
  method: 'post',
  path: `${BASE}/{importId}/validate`,
  summary: 'Read the attached file and report what a commit would do; changes nothing else',
  tags,
  responses: { 200: stored, ...problems },
});

export const commitBaselineImportRoute = defineRoute({
  operationId: 'commitBaselineImport',
  method: 'post',
  path: `${BASE}/{importId}/commit`,
  summary: 'Write a valid file into the WBS and a draft baseline',
  tags,
  responses: { 200: stored, ...problems },
});
