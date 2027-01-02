/**
 * The submittals a specification book asks for
 * (docs/design/specified-against-submitted.md section 11).
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { typedTitle } from '../typed-text.js';
import { REQUIRED_SUBMITTAL_KINDS } from './required-submittal-kinds.js';
import { disciplineCodeSchema } from './submittals.js';

export const BOOK_SOURCES = ['drawing', 'submittal'] as const;
export type BookSource = (typeof BOOK_SOURCES)[number];
export const REQUIRED_SUBMITTAL_STATES = ['accepted', 'withdrawn'] as const;
export const MAX_REQUIRED_SUBMITTALS = 2000;

const source = { source: z.enum(BOOK_SOURCES), sourceId: z.uuid() };
const lineKey = z.string().regex(/^[0-9a-f]{64}$/);

export const bookQuerySchema = z.strictObject(source);
export type BookQuery = z.infer<typeof bookQuerySchema>;

export const bookLineSchema = z.object({
  key: lineKey,
  sectionNo: z.string(),
  clause: z.string(),
  kind: z.enum(REQUIRED_SUBMITTAL_KINDS).nullable(),
  title: z.string(),
  excerpt: z.string(),
  pageNo: z.number().int(),
  /** Already on the list of the project. */
  accepted: z.boolean(),
});
export type BookLineResponse = z.infer<typeof bookLineSchema>;

export const bookReadingSchema = z.object({
  /** `false` while no word of any file of the record has been read. */
  read: z.boolean(),
  /** Part of the book was left out for a limit. */
  truncated: z.boolean(),
  lines: z.array(bookLineSchema),
});
export type BookReadingResponse = z.infer<typeof bookReadingSchema>;

/** What the person decides. Clause, section and page are read from the file again. */
export const acceptRequiredSubmittalSchema = z.strictObject({
  ...source,
  key: lineKey,
  kind: z.enum(REQUIRED_SUBMITTAL_KINDS),
  titleEn: moneyFreeText(typedTitle(200)),
  titleAr: moneyFreeText(typedTitle(200)).optional(),
  disciplineCode: disciplineCodeSchema,
});
export type AcceptRequiredSubmittal = z.infer<typeof acceptRequiredSubmittalSchema>;

export const requiredSubmittalSchema = z.object({
  id: z.uuid(),
  sectionNo: z.string(),
  /** The section of the project's index with that number, where it has one. */
  specSectionId: z.uuid().nullable(),
  clause: z.string(),
  kind: z.enum(REQUIRED_SUBMITTAL_KINDS),
  titleEn: z.string(),
  titleAr: z.string().nullable(),
  disciplineCode: z.string(),
  ...source,
  pageNo: z.number().int(),
  state: z.enum(REQUIRED_SUBMITTAL_STATES),
  acceptedAt: z.iso.datetime({ offset: true }),
});
export type RequiredSubmittal = z.infer<typeof requiredSubmittalSchema>;

export const requiredSubmittalsSchema = z.object({ data: z.array(requiredSubmittalSchema) });
export type RequiredSubmittals = z.infer<typeof requiredSubmittalsSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const refused = { 403: problem('Not allowed'), 404: problem('Nothing there for the caller') };
const list = '/v1/projects/{projectId}/required-submittals';
const tags = ['requirements'];

export const readSpecificationBookRoute = defineRoute({
  operationId: 'readSpecificationBook',
  method: 'get',
  path: '/v1/projects/{projectId}/specification-readings',
  summary: 'The submittals that the words of a drawing or submittal file ask for, proposed.',
  tags,
  request: { query: bookQuerySchema },
  responses: { 200: { description: 'The proposed lines', schema: bookReadingSchema }, ...refused },
});

export const acceptRequiredSubmittalRoute = defineRoute({
  operationId: 'acceptRequiredSubmittal',
  method: 'post',
  path: list,
  summary: 'Put one proposed line on the list of what must be submitted.',
  tags,
  responses: {
    201: { description: 'The accepted line', schema: requiredSubmittalSchema },
    422: problem('REFERENCE_INVALID, REQUIRED_SUBMITTAL_ACCEPTED or MONEY_IN_TEXT'),
    ...refused,
  },
});

export const listRequiredSubmittalsRoute = defineRoute({
  operationId: 'listRequiredSubmittals',
  method: 'get',
  path: list,
  summary: 'What the specification asks to be submitted, as accepted.',
  tags,
  responses: { 200: { description: 'The list', schema: requiredSubmittalsSchema }, ...refused },
});

export const withdrawRequiredSubmittalRoute = defineRoute({
  operationId: 'withdrawRequiredSubmittal',
  method: 'post',
  path: `${list}/{requiredSubmittalId}/withdraw`,
  summary: 'Take a line off the list. The row stays.',
  tags,
  responses: { 200: { description: 'The line', schema: requiredSubmittalSchema }, ...refused },
});
