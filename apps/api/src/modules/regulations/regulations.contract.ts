import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { MAX_RESULTS } from '@pm/regulations';
import { EMIRATE_CODES } from '@pm/rules';
import { z } from 'zod';

// TODO(P3-contracts): move into `@pm/contracts` with the other module contracts.

export const regulationProjectParamSchema = z.uuid();
export const regulationEntryIdSchema = z
  .string()
  .max(40)
  .regex(/^[A-Z]{2,4}(-[A-Z0-9]+)*-\d+$/);

export const searchRegulationsQuerySchema = z.strictObject({
  q: z.string().trim().min(2).max(300),
  /** Another emirate than the project's: searched instead of it, and every hit says so. */
  emirate: z.enum(EMIRATE_CODES).optional(),
  topic: z.string().trim().min(2).max(100).optional(),
  authority: z.string().trim().min(2).max(60).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_RESULTS).optional(),
});
export type SearchRegulationsQuery = z.infer<typeof searchRegulationsQuerySchema>;

/** Our own words, in both languages of the product. The entries stay in that of the source. */
export const bilingualSchema = z.object({ en: z.string(), ar: z.string() });

export const regulationEntrySchema = z.object({
  id: z.string(),
  jurisdiction: z.enum(['federal', ...EMIRATE_CODES]),
  otherEmirate: z.boolean(),
  authorities: z.array(z.string()),
  topic: z.string(),
  title: z.string(),
  /** Word for word from the reference, markdown included. */
  statement: z.string(),
  /** `V` read on an official source, `S` secondary, `U` unconfirmed. */
  mark: z.enum(['V', 'S', 'U']),
  markNotes: z.array(z.string()),
  /** To be shown with the entry: not confirmed, no link, or of another emirate. */
  notices: z.array(bilingualSchema),
  sources: z.array(z.string()),
  sourceFrom: z.enum(['entry', 'referenced', 'section', 'none']),
  readOn: z.iso.date(),
  /** What a later pass of the reference says about this entry, word for word. */
  updates: z.array(z.string()),
  namedBy: z.array(z.string()),
  ruleKeys: z.array(z.string()),
});
export type RegulationEntry = z.infer<typeof regulationEntrySchema>;

export const regulationSearchSchema = z.object({
  /** `not_in_reference` never means that no such rule exists. */
  outcome: z.enum(['found', 'not_in_reference']),
  message: bilingualSchema,
  projectEmirate: z.enum(EMIRATE_CODES).nullable(),
  emirates: z.array(z.enum(EMIRATE_CODES)),
  corpusVersion: z.string(),
  data: z.array(regulationEntrySchema),
  /** Ranked results are not paged: there is no next page. */
  page: z.object({ limit: z.number().int(), nextCursor: z.null() }),
});
export type RegulationSearch = z.infer<typeof regulationSearchSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const common = {
  400: problem('VALIDATION_FAILED.'),
  401: problem('UNAUTHORIZED.'),
  403: problem('FORBIDDEN.'),
  404: problem('NOT_FOUND.'),
};

export const searchRegulationsRoute = defineRoute({
  operationId: 'searchRegulations',
  method: 'get',
  path: '/v1/projects/{projectId}/regulations',
  summary: 'Search the reference of construction rules',
  tags: ['regulations'],
  responses: {
    200: { description: 'The entries found.', schema: regulationSearchSchema },
    ...common,
  },
});

export const getRegulationRoute = defineRoute({
  operationId: 'getRegulation',
  method: 'get',
  path: '/v1/projects/{projectId}/regulations/{entryId}',
  summary: 'One entry of the reference',
  tags: ['regulations'],
  responses: { 200: { description: 'The entry.', schema: regulationEntrySchema }, ...common },
});
