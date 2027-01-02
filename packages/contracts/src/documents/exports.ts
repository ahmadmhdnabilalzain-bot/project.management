/**
 * Exports of a list to a spreadsheet or a PDF (ADR-0017 D4, D6). Every export is a job of the
 * person who asked: the file holds what that person's screen shows, and only they may fetch it.
 */
import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';

export const EXPORT_DATASETS = ['rfis', 'payment-claims', 'progress-report'] as const;
export type ExportDatasetId = (typeof EXPORT_DATASETS)[number];

export const EXPORT_FORMATS = ['xlsx', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_LOCALES = ['en', 'ar'] as const;
export type ExportLocale = (typeof EXPORT_LOCALES)[number];

export const EXPORT_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const;

/** A PDF has a page limit of its own (ADR-0017 D6 amendment), so it holds far fewer rows. */
export const MAX_EXPORT_ROWS: Readonly<Record<ExportFormat, number>> = {
  xlsx: 50_000,
  pdf: 1_000,
};

/** How long a finished file can be fetched. */
export const EXPORT_LIFETIME_DAYS = 7;

/** A larger file is not kept (ADR-0017 D6). */
export const MAX_EXPORT_BYTES = 100 * 1024 * 1024;

/** One person may ask for this many in an hour, and one company may have this many waiting. */
export const MAX_EXPORT_REQUESTS_PER_HOUR = 30;
export const MAX_WAITING_EXPORTS = 50;

/**
 * Why a job failed, beside the `DOCGEN_*` codes of document generation. `EXPORT_ACCESS_LOST`: the
 * person may no longer have the list, so no file was made.
 */
export const EXPORT_FAILURE_CODES = { accessLost: 'EXPORT_ACCESS_LOST' } as const;

export const createExportSchema = z.strictObject({
  dataset: z.enum(EXPORT_DATASETS),
  format: z.enum(EXPORT_FORMATS),
  locale: z.enum(EXPORT_LOCALES),
  /** The filters of the screen, as its list route takes them in the query. */
  filters: z.record(z.string().max(40), z.string().max(200)).default({}),
});
export type CreateExport = z.infer<typeof createExportSchema>;

export const exportJobSchema = z.object({
  id: z.uuid(),
  dataset: z.enum(EXPORT_DATASETS),
  format: z.enum(EXPORT_FORMATS),
  locale: z.enum(EXPORT_LOCALES),
  status: z.enum(EXPORT_STATUSES),
  /** A `DOCGEN_*` code or one of {@link EXPORT_FAILURE_CODES}, once the job has failed. */
  failureCode: z.string().nullable(),
  rowCount: z.int().nullable(),
  createdAt: z.iso.datetime(),
  /** Set once the file exists. */
  expiresAt: z.iso.datetime().nullable(),
});
export type ExportJob = z.infer<typeof exportJobSchema>;

export const exportDownloadSchema = z.object({
  url: z.string(),
  expiresAt: z.iso.datetime(),
});
export type ExportDownload = z.infer<typeof exportDownloadSchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not export this.'),
  404: problem('The project or the export does not exist for the caller.'),
};
const BASE = '/v1/projects/{projectId}/exports';
const tags = ['exports'];

export const createExportRoute = defineRoute({
  operationId: 'createExport',
  method: 'post',
  path: BASE,
  summary: 'Ask for a list as a spreadsheet or a PDF (`Idempotency-Key`)',
  tags,
  responses: {
    202: { description: 'The job.', schema: exportJobSchema },
    400: problem('Bad body or `Idempotency-Key`.'),
    409: problem('The same `Idempotency-Key` is still in progress.'),
    422: problem('The filters are not those of this list.'),
    429: problem('Too many exports in the last hour, or too many still waiting.'),
    ...readProblems,
  },
});

export const getExportRoute = defineRoute({
  operationId: 'getExport',
  method: 'get',
  path: `${BASE}/{exportId}`,
  summary: 'The state of an export of the caller',
  tags,
  responses: {
    200: { description: 'The job.', schema: exportJobSchema },
    ...readProblems,
  },
});

export const downloadExportRoute = defineRoute({
  operationId: 'downloadExport',
  method: 'get',
  path: `${BASE}/{exportId}/download`,
  summary: 'A short-lived link to the file of a finished export',
  tags,
  responses: {
    200: { description: 'The link.', schema: exportDownloadSchema },
    409: problem('The file is not ready.'),
    ...readProblems,
  },
});

export const EXPORT_ROUTES = [createExportRoute, getExportRoute, downloadExportRoute] as const;
