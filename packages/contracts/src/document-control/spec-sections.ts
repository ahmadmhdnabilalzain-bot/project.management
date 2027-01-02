import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { typedLine } from '../typed-line.js';
import { typedTitle } from '../typed-text.js';

/**
 * The index of a project's specification sections (design 02 §2.5.1b). A row is never deleted,
 * only retired, so that an old submittal keeps its section. Counts and status in the register are
 * the caller's own: only submittals the caller may read are counted.
 */
export const SPEC_SECTION_STATUSES = ['active', 'retired'] as const;
export type SpecSectionStatus = (typeof SPEC_SECTION_STATUSES)[number];

export const SPEC_SECTION_SOURCES = ['imported', 'manual'] as const;
export type SpecSectionSource = (typeof SPEC_SECTION_SOURCES)[number];

/** Where the latest specification submittal of a section stands, as the caller reads it. */
export const SPEC_SECTION_PROGRESS = [
  'not_submitted',
  'draft',
  'in_review',
  'returned',
  'rejected',
  'approved',
  'approved_with_comments',
  'withdrawn',
] as const;
export type SpecSectionProgress = (typeof SPEC_SECTION_PROGRESS)[number];

export const MAX_SPEC_SECTION_NO = 32;
export const MAX_SPEC_SECTION_ROWS = 2000;
/** The largest file text accepted: 2000 rows of two titles. */
export const MAX_SPEC_SECTION_FILE = 500_000;
export const DEFAULT_SPEC_SECTION_LIMIT = 200;
export const MAX_SPEC_SECTION_LIMIT = 500;

/** As written, for example `09 30 13`. */
// Every space is written as the ordinary one: the database and the server would not otherwise
// agree on which characters are spaces when two numbers are compared.
const sectionNo = moneyFreeText(
  typedLine(MAX_SPEC_SECTION_NO).transform((value) => value.replace(/\s/g, ' ')),
).refine((value) => /[^\s.]/.test(value), 'Give the number, not only spaces and dots.');
const fields = {
  titleEn: moneyFreeText(typedTitle(200)),
  titleAr: moneyFreeText(typedTitle(200)),
  division: moneyFreeText(typedLine(100)),
};

export const createSpecSectionRequestSchema = z.strictObject({
  sectionNo,
  titleEn: fields.titleEn,
  titleAr: fields.titleAr.optional(),
  division: fields.division.optional(),
});
export type CreateSpecSectionRequest = z.infer<typeof createSpecSectionRequestSchema>;

export const updateSpecSectionRequestSchema = z
  .strictObject({
    titleEn: fields.titleEn.optional(),
    titleAr: fields.titleAr.nullable().optional(),
    division: fields.division.nullable().optional(),
    status: z.enum(SPEC_SECTION_STATUSES).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { error: 'Send at least one field.' });
export type UpdateSpecSectionRequest = z.infer<typeof updateSpecSectionRequestSchema>;

/** The text of a CSV file: `section_no`, `title_en` and optionally `title_ar`, `division`. */
export const importSpecSectionsRequestSchema = z.strictObject({
  csv: z.string().min(1).max(MAX_SPEC_SECTION_FILE),
});
export type ImportSpecSectionsRequest = z.infer<typeof importSpecSectionsRequestSchema>;

export const specSectionImportSchema = z.object({
  added: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  /** Columns of the file that were not read. */
  ignoredColumns: z.array(z.string()),
});
export type SpecSectionImport = z.infer<typeof specSectionImportSchema>;

export const specSectionSchema = z.object({
  id: z.uuid(),
  sectionNo: z.string(),
  titleEn: z.string(),
  titleAr: z.string().nullable(),
  division: z.string().nullable(),
  status: z.enum(SPEC_SECTION_STATUSES),
  source: z.enum(SPEC_SECTION_SOURCES),
  rowVersion: z.number().int(),
});
export type SpecSection = z.infer<typeof specSectionSchema>;

export const specSectionRowSchema = specSectionSchema.extend({
  /** Submittals of kind `specification` for this section. */
  submittalCount: z.number().int(),
  /** Submittals of every other kind that name it. */
  relatedCount: z.number().int(),
  progress: z.enum(SPEC_SECTION_PROGRESS),
  /** Of the latest specification submittal. */
  outcomeCode: z.string().nullable(),
  /** Points of that submittal still waiting for the contractor's answer. */
  openPointCount: z.number().int(),
});
export type SpecSectionRow = z.infer<typeof specSectionRowSchema>;

export const listSpecSectionsQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_SPEC_SECTION_LIMIT)
    .default(DEFAULT_SPEC_SECTION_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  /** Part of the number or of either title. */
  q: z.string().trim().min(2).max(100).optional(),
});
export type ListSpecSectionsQuery = z.infer<typeof listSpecSectionsQuerySchema>;

export const specSectionPageSchema = z.object({
  data: z.array(specSectionRowSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type SpecSectionPage = z.infer<typeof specSectionPageSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const base = '/v1/projects/{projectId}/spec-sections';

export const listSpecSectionsRoute = defineRoute({
  operationId: 'listSpecSections',
  method: 'get',
  path: base,
  summary: 'The specification sections of the project in number order, with their submittals.',
  tags: ['spec-sections'],
  responses: {
    200: { description: 'A page', schema: specSectionPageSchema },
    400: problem('Invalid query or cursor'),
    403: problem('Not allowed'),
    404: problem('The project does not exist for the caller'),
  },
});

export const createSpecSectionRoute = defineRoute({
  operationId: 'createSpecSection',
  method: 'post',
  path: base,
  summary: 'Add one section to the index.',
  tags: ['spec-sections'],
  responses: {
    201: { description: 'Created', schema: specSectionSchema },
    400: problem('Invalid body'),
    403: problem('Not allowed'),
    404: problem('The project does not exist for the caller'),
    422: problem('`SPEC_SECTION_DUPLICATE`: the index already has this number'),
  },
});

export const updateSpecSectionRoute = defineRoute({
  operationId: 'updateSpecSection',
  method: 'patch',
  path: `${base}/{sectionId}`,
  summary: 'Change a section, or retire it. The number never changes.',
  tags: ['spec-sections'],
  responses: {
    200: { description: 'Updated', schema: specSectionSchema },
    400: problem('Invalid body'),
    403: problem('Not allowed'),
    404: problem('No such section'),
    409: problem('`STALE_VERSION`'),
    428: problem('`If-Match` is required'),
  },
});

export const importSpecSectionsRoute = defineRoute({
  operationId: 'importSpecSections',
  method: 'post',
  path: `${base}/import`,
  summary: 'Load the index from a CSV file: rows are added or updated by number, never removed.',
  tags: ['spec-sections'],
  responses: {
    200: { description: 'What the file changed', schema: specSectionImportSchema },
    400: problem('The file cannot be read; `errors[]` names each line'),
    403: problem('Not allowed'),
    404: problem('The project does not exist for the caller'),
  },
});
