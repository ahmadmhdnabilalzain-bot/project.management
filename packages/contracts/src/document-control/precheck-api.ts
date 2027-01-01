import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { typedLine } from '../typed-line.js';
import {
  FILE_NAME_PLACEHOLDERS,
  MAX_FILE_NAME_PATTERN,
  PRECHECK_DETAIL_CODES,
  PRECHECK_KEYS,
  PRECHECK_RESULTS,
  PRECHECK_SEVERITIES,
  REVISION_SCHEMES,
  sheetRegionSchema,
  TITLE_BLOCK_FIELDS,
} from './precheck-rules.js';
import { SUBMITTAL_KINDS } from './submittals.js';

const knownPlaceholders = new RegExp(
  `\\{(?:${FILE_NAME_PLACEHOLDERS.filter((name) => name !== 'SEQ').join('|')}|SEQ:[1-9])\\}`,
  'g',
);

/** Placeholders and plain text. A regular expression is not a pattern here. */
const fileNamePattern = moneyFreeText(typedLine(MAX_FILE_NAME_PATTERN)).refine(
  (pattern) => !/[{}*+?^$|\\[\]()]/.test(pattern.replaceAll(knownPlaceholders, '')),
  { error: 'Use plain text and the listed placeholders only.' },
);

export const titleBlockParamsSchema = z.strictObject({
  fields: z.array(z.enum(TITLE_BLOCK_FIELDS)).min(1),
  regions: z.array(sheetRegionSchema).min(1).max(4),
});
export const revisionSchemeParamsSchema = z.strictObject({
  /** Null: any of the schemes. */
  scheme: z.enum(REVISION_SCHEMES).nullable(),
  regions: z.array(sheetRegionSchema).min(1).max(4),
});
export const fileNameParamsSchema = z.strictObject({
  /** Per kind. A kind without one is not checked. */
  patterns: z.partialRecord(z.enum(SUBMITTAL_KINDS), fileNamePattern),
});

const settingBase = {
  enabled: z.boolean(),
  severity: z.enum(PRECHECK_SEVERITIES),
  kinds: z.array(z.enum(SUBMITTAL_KINDS)),
};
export const precheckSettingSchema = z.discriminatedUnion('checkKey', [
  z.strictObject({
    checkKey: z.literal('title_block_present'),
    ...settingBase,
    params: titleBlockParamsSchema,
  }),
  z.strictObject({
    checkKey: z.literal('revision_scheme'),
    ...settingBase,
    params: revisionSchemeParamsSchema,
  }),
  z.strictObject({
    checkKey: z.literal('file_name_convention'),
    ...settingBase,
    params: fileNameParamsSchema,
  }),
]);
export type PrecheckSetting = z.infer<typeof precheckSettingSchema>;

export const precheckSettingsSchema = z.object({ data: z.array(precheckSettingSchema) });
export type PrecheckSettings = z.infer<typeof precheckSettingsSchema>;

export const precheckFindingSchema = z.object({
  checkKey: z.enum(PRECHECK_KEYS),
  result: z.enum(PRECHECK_RESULTS),
  severity: z.enum(PRECHECK_SEVERITIES),
  attachmentId: z.uuid(),
  filename: z.string(),
  sheetRef: z.string().nullable(),
  detailCode: z.enum(PRECHECK_DETAIL_CODES).nullable(),
  found: z.string().nullable(),
  expected: z.string().nullable(),
});
export type PrecheckFinding = z.infer<typeof precheckFindingSchema>;

/** The last run over one revision. `ranAt` is null when none has run. */
export const precheckReportSchema = z.object({
  ranAt: z.iso.datetime().nullable(),
  data: z.array(precheckFindingSchema),
});
export type PrecheckReport = z.infer<typeof precheckReportSchema>;

export const precheckQuerySchema = z.strictObject({
  revisionNo: z.coerce.number().int().min(1).optional(),
});
export type PrecheckQuery = z.infer<typeof precheckQuerySchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const notThere = { 403: problem('Not allowed'), 404: problem('Nothing there for the caller') };
const submittal = '/v1/projects/{projectId}/submittals/{submittalId}/precheck';
const settings = '/v1/projects/{projectId}/precheck-settings';

export const runPrecheckRoute = defineRoute({
  operationId: 'runPrecheck',
  method: 'post',
  path: submittal,
  summary: 'Check the files of a draft. Nothing changes but the stored findings.',
  tags: ['submittals'],
  responses: {
    200: { description: 'What the run found', schema: precheckReportSchema },
    ...notThere,
    409: problem('The submittal is not a draft'),
  },
});

export const readPrecheckRoute = defineRoute({
  operationId: 'readPrecheck',
  method: 'get',
  path: submittal,
  summary: 'The findings of a revision: its submit run, or else its latest run.',
  tags: ['submittals'],
  responses: { 200: { description: 'The findings', schema: precheckReportSchema }, ...notThere },
});

export const listPrecheckSettingsRoute = defineRoute({
  operationId: 'listPrecheckSettings',
  method: 'get',
  path: settings,
  summary: 'How the project checks files before they are sent.',
  tags: ['submittals'],
  responses: {
    200: { description: 'One setting per check', schema: precheckSettingsSchema },
    ...notThere,
  },
});

export const savePrecheckSettingRoute = defineRoute({
  operationId: 'savePrecheckSetting',
  method: 'put',
  path: settings,
  summary: 'Set one check of the project. Later runs follow it; earlier findings keep theirs.',
  tags: ['submittals'],
  responses: {
    200: { description: 'The setting as saved', schema: precheckSettingSchema },
    400: problem('Invalid setting'),
    ...notThere,
  },
});
