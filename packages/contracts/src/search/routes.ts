import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/** The kinds of record one search reads, in the order a screen shows them. */
export const SEARCH_KINDS = ['drawing', 'submittal', 'rfi', 'inspection', 'blocker'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export const SEARCH_QUERY_MIN = 2;
export const SEARCH_QUERY_MAX = 256;
export const DEFAULT_SEARCH_LIMIT = 5;
export const MAX_SEARCH_LIMIT = 50;

export const searchQuerySchema = z.strictObject({
  q: z.string().trim().min(SEARCH_QUERY_MIN).max(SEARCH_QUERY_MAX),
  kind: z.enum(SEARCH_KINDS).optional(),
  /** Results of each kind. Totals count every result, whatever the limit. */
  limit: z.coerce.number().int().min(1).max(MAX_SEARCH_LIMIT).default(DEFAULT_SEARCH_LIMIT),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

const snippetPartSchema = z.strictObject({ text: z.string(), match: z.boolean() });
export type SearchSnippetPart = z.infer<typeof snippetPartSchema>;

const searchHitSchema = z.strictObject({
  id: z.uuid(),
  ref: z.string().nullable(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  /** From the record's text, when a word of it matched beyond the reference and the titles. */
  snippet: z.array(snippetPartSchema).nullable(),
  updatedAt: z.iso.datetime(),
  /** Present when the record holds some of the words and not all. They follow the full matches. */
  partial: z.literal(true).optional(),
});
export type SearchHit = z.infer<typeof searchHitSchema>;

export const searchResponseSchema = z.strictObject({
  /** Only kinds with a result; the counts are of what the caller may open. */
  groups: z.array(
    z.strictObject({
      kind: z.enum(SEARCH_KINDS),
      /** Records that answer the whole query; partial matches are not counted. */
      total: z.number().int().min(0),
      items: z.array(searchHitSchema),
    }),
  ),
  total: z.number().int().min(0),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

const problem = (description: string) => ({
  description,
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});

export const searchRoute = defineRoute({
  operationId: 'searchProject',
  method: 'get',
  path: '/v1/projects/{projectId}/search',
  summary: 'One search over every record of the project the caller may open.',
  tags: ['search'],
  responses: {
    200: { description: 'What matched, by kind.', schema: searchResponseSchema },
    400: problem('The query is too short or too long.'),
    401: problem('Not signed in.'),
    404: problem('No such project for this caller.'),
    422: problem('The query holds a NUL character.'),
    429: problem('Too many searches by this person or in this tenant; `Retry-After` says when.'),
  },
});

export const SEARCH_ROUTES = [searchRoute];
