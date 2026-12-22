import {
  defineRoute,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
  moneyFreeText,
} from '@pm/contracts';
import { z } from 'zod';
import { MAX_PATTERN_LENGTH, SEQUENCE_SCOPES } from './number-pattern.js';
import { SERIES_PATTERN, tokenCodeSchema } from './record-number.js';

// Kept beside the module, like the attendance contract, until the module contracts move into
// `@pm/contracts`.

export const projectIdParamSchema = z.uuid();
export const seriesParamSchema = z.string().regex(SERIES_PATTERN);

const pattern = z.string().min(1).max(MAX_PATTERN_LENGTH);

export const setSchemeRequestSchema = z.strictObject({
  pattern: moneyFreeText(pattern),
  sequenceScope: z.enum(SEQUENCE_SCOPES).default('project_type'),
  /** Why the pattern is set or changed; kept with the version. */
  reason: moneyFreeText(z.string().trim().min(1).max(500)).refine(
    (value) => !/\p{Cc}/u.test(value),
    'Control characters are not allowed.',
  ),
});
export type SetSchemeRequest = z.infer<typeof setSchemeRequestSchema>;

export const previewQuerySchema = z.strictObject({
  /** A pattern to try. Without it the stored pattern, or the default, is previewed. */
  pattern: pattern.optional(),
  sequenceScope: z.enum(SEQUENCE_SCOPES).optional(),
  originatorCode: tokenCodeSchema.optional(),
  disciplineCode: tokenCodeSchema.optional(),
  typeCode: tokenCodeSchema.optional(),
  zoneCode: tokenCodeSchema.optional(),
  levelCode: tokenCodeSchema.optional(),
});
export type PreviewQuery = z.infer<typeof previewQuerySchema>;

export const schemeSchema = z.object({
  series: z.string(),
  pattern: z.string(),
  sequenceScope: z.enum(SEQUENCE_SCOPES),
  /** True while the project has not stored its own pattern. */
  isDefault: z.boolean(),
  /** True once a number of the series has been issued: the sequence scope can no longer change. */
  isScopeFrozen: z.boolean(),
  /** The pattern version. Send it back in `If-Match`. 0 while nothing is stored. */
  rowVersion: z.number().int(),
});
export type SchemeResponse = z.infer<typeof schemeSchema>;

export const schemeListSchema = z.object({ items: z.array(schemeSchema) });
export type SchemeListResponse = z.infer<typeof schemeListSchema>;

export const previewSchema = z.object({ nextNumber: z.string() });
export type PreviewResponse = z.infer<typeof previewSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const BASE = '/v1/projects/{projectId}/numbering-schemes';
const tags = ['numbering'];

export const listSchemesRoute = defineRoute({
  operationId: 'listNumberingSchemes',
  method: 'get',
  path: BASE,
  summary: 'The number patterns this project has stored',
  tags,
  responses: { 200: { description: 'Stored patterns.', schema: schemeListSchema } },
});

export const getSchemeRoute = defineRoute({
  operationId: 'getNumberingScheme',
  method: 'get',
  path: `${BASE}/{series}`,
  summary: 'The number pattern of one record series, stored or default',
  tags,
  responses: { 200: { description: 'The pattern.', schema: schemeSchema } },
});

export const setSchemeRoute = defineRoute({
  operationId: 'setNumberingScheme',
  method: 'put',
  path: `${BASE}/{series}`,
  summary: 'Set or change the number pattern of a series; it applies to new numbers only',
  tags,
  responses: {
    200: { description: 'The stored pattern.', schema: schemeSchema },
    409: problem('STALE_VERSION: If-Match does not match.'),
    422: problem(
      'NUMBERING_PATTERN_INVALID, NUMBERING_PATTERN_COLLISION or NUMBERING_SCHEME_FROZEN.',
    ),
    428: problem('PRECONDITION_REQUIRED: If-Match is missing.'),
  },
});

export const previewSchemeRoute = defineRoute({
  operationId: 'previewNumberingScheme',
  method: 'get',
  path: `${BASE}/{series}/preview`,
  summary: 'The next number of a series, without using it up',
  tags,
  responses: {
    200: { description: 'The next number.', schema: previewSchema },
    422: problem('NUMBERING_PATTERN_INVALID, NUMBERING_VALUE_MISSING or NUMBERING_NUMBER_TAKEN.'),
  },
});
