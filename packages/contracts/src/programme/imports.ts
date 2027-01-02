/** Bringing a Primavera or Project file into the programme, and taking it out again. */
import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';

export const PROGRAMME_FILE_FORMATS = ['xer', 'xml'] as const;

/** The code pages an XER may be in; it states none, so the caller may have to. */
export const PROGRAMME_CODE_PAGES = [
  'utf-8',
  'windows-1250',
  'windows-1251',
  'windows-1252',
  'windows-1256',
] as const;

export type ProgrammeCodePage = (typeof PROGRAMME_CODE_PAGES)[number];

/** Names, on a download, the activities whose second constraint the file could not hold. */
export const CONSTRAINTS_NOT_KEPT_HEADER = 'x-pm-constraints-not-kept';
/** What else a written file does not hold, as counts by kind: `CODE_NOT_KEPT=12`. */
export const NOT_KEPT_HEADER = 'x-pm-not-kept';

export const createProgrammeImportSchema = z.strictObject({
  format: z.enum(PROGRAMME_FILE_FORMATS),
});

export const applyProgrammeImportSchema = z.strictObject({
  attachmentId: z.uuid(),
  /** Where an activity goes whose breakdown in the file matches no node of the project. */
  defaultWbsNodeId: z.uuid(),
  /** For an XER whose code page cannot be told (`FILE_ENCODING_UNKNOWN` in the report). */
  codePage: z.enum(PROGRAMME_CODE_PAGES).optional(),
  /**
   * Applies although it takes something away: activities of the programme that have no match in the
   * file (by code, in Project XML by code and name), with their Arabic names and responsible
   * companies, or links of the file that cannot be held. Without it the report lists them all and
   * nothing changes.
   */
  discardUnmatched: z.boolean().optional(),
});

/** Places and codes only: nothing read from the file is repeated, but an id or an activity code. */
export const programmeImportReportSchema = z.object({
  activities: z.int().min(0),
  links: z.int().min(0),
  /** Why the programme as a whole was refused, as a problem code. */
  refusal: z.string().nullable(),
  faults: z.array(z.object({ table: z.string(), ref: z.string(), field: z.string() })),
  /** Skipped links and activities and every loss are whole; only other notes are cut. */
  warnings: z.array(z.object({ code: z.string(), ref: z.string() })),
  warningsLeftOut: z.int().min(0),
});

export const programmeImportSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  format: z.enum(PROGRAMME_FILE_FORMATS),
  /** `invalid`: nothing was changed; another file may be attached and applied. */
  status: z.enum(['awaiting_file', 'invalid', 'applied']),
  report: programmeImportReportSchema.nullable(),
});

export const programmeImportListSchema = z.object({
  imports: z.array(programmeImportSchema).max(1),
});
export type ProgrammeImportList = z.infer<typeof programmeImportListSchema>;

export type CreateProgrammeImport = z.infer<typeof createProgrammeImportSchema>;
export type ApplyProgrammeImport = z.infer<typeof applyProgrammeImportSchema>;
export type ProgrammeImportReport = z.infer<typeof programmeImportReportSchema>;
export type ProgrammeImport = z.infer<typeof programmeImportSchema>;

const BASE = '/v1/projects/{projectId}/programme/imports';
const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const problems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project, its programme or the import does not exist for the caller.'),
  422: problem('A rule refused the request; see `code`.'),
};
const stored = { description: 'The import.', schema: programmeImportSchema };

export const createProgrammeImportRoute = defineRoute({
  operationId: 'createProgrammeImport',
  method: 'post',
  path: BASE,
  summary: 'Open an import; the file is then attached to it as `text/plain`',
  tags: ['programme'],
  responses: { 201: stored, ...problems },
});

export const listProgrammeImportsRoute = defineRoute({
  operationId: 'listProgrammeImports',
  method: 'get',
  path: BASE,
  summary: 'The import the programme came from; only its file can be written back',
  tags: ['programme'],
  responses: {
    200: { description: 'That import, or none.', schema: programmeImportListSchema },
    ...problems,
  },
});

export const getProgrammeImportRoute = defineRoute({
  operationId: 'getProgrammeImport',
  method: 'get',
  path: `${BASE}/{importId}`,
  summary: 'An import and its report',
  tags: ['programme'],
  responses: { 200: stored, ...problems },
});

export const applyProgrammeImportRoute = defineRoute({
  operationId: 'applyProgrammeImport',
  method: 'post',
  path: `${BASE}/{importId}/apply`,
  summary:
    'Replace the programme with the attached file, or say why not (`If-Match`, `Idempotency-Key`)',
  tags: ['programme'],
  responses: {
    200: stored,
    ...problems,
    409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is in progress.'),
    428: problem('`If-Match` is missing.'),
  },
});

export const exportImportedProgrammeRoute = defineRoute({
  operationId: 'exportImportedProgramme',
  method: 'get',
  path: `${BASE}/{importId}/export`,
  summary: 'The imported file with the changes made since, everything else as it came',
  tags: ['programme'],
  responses: {
    200: {
      description: 'The file, in the format it was imported in.',
      schema: z.string(),
      contentType: 'application/octet-stream',
    },
    ...problems,
  },
});

export const PROGRAMME_IMPORT_ROUTES = [
  createProgrammeImportRoute,
  listProgrammeImportsRoute,
  getProgrammeImportRoute,
  applyProgrammeImportRoute,
  exportImportedProgrammeRoute,
] as const;
