import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/**
 * Work packages and locations of a project from one file (CSV or Excel), at set-up. A preview
 * writes nothing; the import adds and renames and never removes.
 */

/** The file as sent: small enough for the JSON body limit. The command takes larger ones. */
export const MAX_STRUCTURE_UPLOAD_BYTES = 700 * 1024;

export const STRUCTURE_FAULT_CODES = [
  'UNREADABLE',
  'EMPTY_FILE',
  'UNKNOWN_COLUMN',
  'MISSING_COLUMN',
  'REPEATED_COLUMN',
  'TOO_MANY_ROWS',
  'VALUE_COUNT',
  'NOT_TEXT',
  'DUPLICATE_ROW',
  'BAD_CODE',
  'BAD_PARENT',
  'TOO_DEEP',
  'BAD_NODE_TYPE',
  'NAME_REQUIRED',
  'NAME_TOO_LONG',
  'COMPANY_ON_LOCATION',
  'TYPE_CHANGE',
  'UNKNOWN_PARENT',
  'BAD_NESTING',
  'UNKNOWN_COMPANY',
  'AMBIGUOUS_COMPANY',
  'NOT_CONTRACTOR',
  'MEASURED_COMPANY',
  'MEASURED_PARENT',
] as const;
export type StructureFaultCode = (typeof STRUCTURE_FAULT_CODES)[number];

export const structureFileSchema = z.strictObject({
  /** The file's bytes in base64: CSV in UTF-8, or an .xlsx workbook. */
  content: z
    .base64()
    .min(1)
    .max(Math.ceil(MAX_STRUCTURE_UPLOAD_BYTES / 3) * 4),
});
export type StructureFileUpload = z.infer<typeof structureFileSchema>;

const counts = {
  added: z.number().int(),
  renamed: z.number().int(),
  companiesSet: z.number().int(),
  leavesWithoutCompany: z.number().int(),
  /** Nodes of the project that the file does not name. They stay. */
  notInFile: z.number().int(),
};

export const structureFaultSchema = z.object({
  /** The row of the sheet or the line of the CSV, from 1. */
  row: z.number().int(),
  column: z.string().nullable(),
  code: z.enum(STRUCTURE_FAULT_CODES),
  params: z.record(z.string(), z.string()),
});
export type StructureFault = z.infer<typeof structureFaultSchema>;

export const MAX_FAULTS_SHOWN = 200;

/** One node as it will be stored, so that a changed code is seen before it is written. */
export const structureEntrySchema = z.object({
  row: z.number().int(),
  kind: z.enum(['wbs', 'location']),
  /** The codes from the top of the tree, as stored. */
  code: z.string(),
  nameEn: z.string(),
  /** Null for a row that changes nothing. */
  change: z.enum(['added', 'renamed', 'company']).nullable(),
});
export type StructureEntry = z.infer<typeof structureEntrySchema>;

export const structurePreviewSchema = z.object({
  ...counts,
  /** The first faults; `faultCount` says how many there are. With any, nothing can be imported. */
  faults: z.array(structureFaultSchema).max(MAX_FAULTS_SHOWN),
  faultCount: z.number().int(),
  /** Every node that changes, and the first rows that do not, in the order of the file. */
  entries: z.array(structureEntrySchema),
  /** Rows of the template left in the file, which are not imported. */
  exampleRows: z.number().int(),
});
export type StructurePreview = z.infer<typeof structurePreviewSchema>;

export const structureImportedSchema = z.object(counts);
export type StructureImported = z.infer<typeof structureImportedSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['project-register'] as const;
const PATH = '/v1/project-register/{projectId}/structure-imports';
const common = {
  400: problem('The request is invalid.'),
  401: problem('Authentication is required.'),
  403: problem("Only the host's administrator imports a project's structure."),
  404: problem('No such project.'),
};

export const previewStructureImportRoute = defineRoute({
  operationId: 'previewStructureImport',
  method: 'post',
  path: `${PATH}/preview`,
  summary: 'What a file would add and change, and every fault in it. Writes nothing.',
  tags,
  responses: { 200: { description: 'The preview.', schema: structurePreviewSchema }, ...common },
});

export const importStructureRoute = defineRoute({
  operationId: 'importStructure',
  method: 'post',
  path: PATH,
  summary: 'Add and rename from a file that has no fault (Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'What was done.', schema: structureImportedSchema },
    422: problem('The file has faults; preview it to see them.'),
    ...common,
  },
});
