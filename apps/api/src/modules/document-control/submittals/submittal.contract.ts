import {
  defineRoute,
  moneyFreeText,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { z } from 'zod';
import { SUBMITTAL_KINDS } from './domain/submittal-requirements.js';
import { SUBMITTAL_STATES } from './domain/submittal-state.js';

export const DEFAULT_LIST_LIMIT = 50;
export const MAX_LIST_LIMIT = 200;

/** A line of text a person types: shown on screens and printed on the review sheet. */
const line = (max: number) =>
  moneyFreeText(
    z
      .string()
      .trim()
      .min(1)
      .max(max)
      .refine((value) => !/\p{Cc}/u.test(value), 'must not contain control characters'),
  );

const editableFields = {
  titleEn: line(200),
  titleAr: line(200),
  disciplineCode: z.string().regex(/^[A-Z0-9]{1,10}$/),
  wbsNodeId: z.uuid(),
  locationNodeId: z.uuid(),
  specSection: line(60),
  countryOfOrigin: z.string().regex(/^[A-Z]{2}$/),
  drawingRef: line(100),
  subcontractorOrganisationId: z.uuid(),
};

/** `{ field: schema }` with every field optional, and also clearable when `nullable`. */
function optionalShape<S extends Record<string, z.ZodType>>(shape: S) {
  return Object.fromEntries(
    Object.entries(shape).map(([key, schema]) => [key, schema.optional()]),
  ) as { [K in keyof S]: z.ZodOptional<S[K]> };
}

function clearableShape<S extends Record<string, z.ZodType>>(shape: S) {
  return Object.fromEntries(
    Object.entries(shape).map(([key, schema]) => [key, schema.nullable().optional()]),
  ) as { [K in keyof S]: z.ZodOptional<z.ZodNullable<S[K]>> };
}

export const createSubmittalRequestSchema = z
  .strictObject({ kind: z.enum(SUBMITTAL_KINDS), ...optionalShape(editableFields) })
  .refine((body) => body.titleEn !== undefined || body.titleAr !== undefined, {
    error: 'A title in English or Arabic is required.',
    path: ['titleEn'],
  });
export type CreateSubmittalRequest = z.infer<typeof createSubmittalRequestSchema>;

export const updateSubmittalRequestSchema = z
  .strictObject(clearableShape(editableFields))
  .refine((body) => Object.keys(body).length > 0, { error: 'Send at least one field.' });
export type UpdateSubmittalRequest = z.infer<typeof updateSubmittalRequestSchema>;

export const projectIdParamSchema = z.uuid();
export const submittalIdParamSchema = z.uuid();

export const listSubmittalsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
  cursor: z.string().min(1).max(200).optional(),
  kind: z.enum(SUBMITTAL_KINDS).optional(),
  state: z.enum(SUBMITTAL_STATES).optional(),
});
export type ListSubmittalsQuery = z.infer<typeof listSubmittalsQuerySchema>;

export const submittalSchema = z.object({
  id: z.uuid(),
  /** Null until the first submit. */
  ref: z.string().nullable(),
  kind: z.enum(SUBMITTAL_KINDS),
  state: z.enum(SUBMITTAL_STATES),
  /** The latest revision the caller may read; a newer draft of another company is not shown. */
  revisionNo: z.number().int(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  specSection: z.string().nullable(),
  countryOfOrigin: z.string().nullable(),
  drawingRef: z.string().nullable(),
  disciplineCode: z.string().nullable(),
  wbsNodeId: z.uuid().nullable(),
  locationNodeId: z.uuid().nullable(),
  subcontractorOrganisationId: z.uuid().nullable(),
  ownerOrganisationId: z.uuid(),
  handlerUserId: z.uuid(),
  rowVersion: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type SubmittalResponse = z.infer<typeof submittalSchema>;

export const submittalListSchema = z.object({
  data: z.array(submittalSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type SubmittalListResponse = z.infer<typeof submittalListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const COLLECTION = '/projects/{projectId}/submittals';
const ITEM = `${COLLECTION}/{submittalId}`;
const tags = ['submittals'];

export const createSubmittalRoute = defineRoute({
  operationId: 'createSubmittal',
  method: 'post',
  path: COLLECTION,
  summary: 'Create a draft submittal. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The draft', schema: submittalSchema },
    400: problem('Invalid request or missing key'),
    403: problem('Not allowed'),
    422: problem('A reference is not valid, or the text holds an amount'),
  },
});

export const listSubmittalsRoute = defineRoute({
  operationId: 'listSubmittals',
  method: 'get',
  path: COLLECTION,
  summary:
    'The submittal register: what the caller’s company holds, newest first. A page hidden by discipline or location rights may be empty and still name a next cursor.',
  tags,
  responses: {
    200: { description: 'A page', schema: submittalListSchema },
    400: problem('Invalid query or cursor'),
    403: problem('Not allowed'),
  },
});

export const getSubmittalRoute = defineRoute({
  operationId: 'getSubmittal',
  method: 'get',
  path: ITEM,
  summary: 'One submittal. The `ETag` is its row version.',
  tags,
  responses: {
    200: { description: 'The submittal', schema: submittalSchema },
    403: problem('Not allowed'),
    404: problem('Missing, or not shared with the caller’s company'),
  },
});

export const updateSubmittalRoute = defineRoute({
  operationId: 'updateSubmittal',
  method: 'patch',
  path: ITEM,
  summary: 'Change a draft. Needs `If-Match`; `null` clears a field.',
  tags,
  responses: {
    200: { description: 'The draft', schema: submittalSchema },
    400: problem('Invalid request'),
    403: problem('Not allowed'),
    404: problem('Missing, or not shared with the caller’s company'),
    409: problem('Changed by someone else'),
    422: problem('Not a draft, a reference is not valid, or the text holds an amount'),
    428: problem('`If-Match` is missing'),
  },
});
