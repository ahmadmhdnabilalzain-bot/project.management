import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';
import { KEY_PATTERN } from './draft-document.js';
import { formVersionSchema, formVersionSummarySchema } from './form-version.contract.js';

// TODO(P3-contracts): move to `@pm/contracts` with the other module contracts.

export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;

export const definitionIdParamSchema = z.uuid();

export const listDefinitionsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
  /** The key of the last item of the previous page. */
  cursor: z.string().regex(KEY_PATTERN).optional(),
});
export type ListDefinitionsQuery = z.infer<typeof listDefinitionsQuerySchema>;

/** The document is checked by `parseDraftDocument` (a draft) and `@pm/forms` (at publish). */
export const saveDocumentRequestSchema = z.strictObject({
  document: z.record(z.string(), z.unknown()),
});
export type SaveDocumentRequest = z.infer<typeof saveDocumentRequestSchema>;

export const formDefinitionSchema = z.object({
  id: z.uuid(),
  key: z.string(),
  kind: z.string(),
  origin: z.enum(['system', 'tenant']),
  ownerOrgId: z.uuid(),
  /** The host's templates serve every project; another organisation's, those it takes part in. */
  ownerIsHost: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type FormDefinitionResponse = z.infer<typeof formDefinitionSchema>;

export const formDefinitionDetailSchema = formDefinitionSchema.extend({
  /** Newest first. */
  versions: z.array(formVersionSummarySchema),
});
export type FormDefinitionDetailResponse = z.infer<typeof formDefinitionDetailSchema>;

export const definitionListSchema = z.object({
  items: z.array(formDefinitionSchema),
  nextCursor: z.string().nullable(),
});
export type DefinitionListResponse = z.infer<typeof definitionListSchema>;

export const formDraftSchema = z.object({
  definitionId: z.uuid(),
  document: z.record(z.string(), z.unknown()),
  derivedFromVersionId: z.uuid().nullable(),
  /** The concurrency token: send it back in `If-Match` (also in the `ETag` header). */
  rowVersion: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type FormDraftResponse = z.infer<typeof formDraftSchema>;

const bilingual = z.object({ en: z.string(), ar: z.string() });
export const lintReportSchema = z.object({
  ok: z.boolean(),
  /** Issues beyond the ones listed. */
  omitted: z.number().int(),
  issues: z.array(
    z.object({
      code: z.string(),
      path: z.array(z.union([z.string(), z.number()])),
      message: bilingual,
    }),
  ),
});
export type LintReportResponse = z.infer<typeof lintReportSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['form-definitions'] as const;
const common = {
  401: problem('Authentication is required.'),
  403: problem('The role does not allow this.'),
  404: problem('No such definition.'),
};

export const listDefinitionsRoute = defineRoute({
  operationId: 'listFormDefinitions',
  method: 'get',
  path: '/v1/form-definitions',
  summary: 'List the form definitions of the tenant.',
  tags,
  responses: {
    200: { description: 'One page, ordered by key.', schema: definitionListSchema },
    400: problem('Invalid query.'),
    ...common,
  },
});

export const createDefinitionRoute = defineRoute({
  operationId: 'createFormDefinition',
  method: 'post',
  path: '/v1/form-definitions',
  summary: 'Create a form definition with its first draft (Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'Created.', schema: formDefinitionSchema },
    400: problem('The document cannot be stored.'),
    422: problem('Text holds an amount, the key is taken, or the idempotency key was reused.'),
    ...common,
  },
});

export const getDefinitionRoute = defineRoute({
  operationId: 'getFormDefinition',
  method: 'get',
  path: '/v1/form-definitions/{definitionId}',
  summary: 'Read a definition and its versions.',
  tags,
  responses: {
    200: { description: 'The definition.', schema: formDefinitionDetailSchema },
    ...common,
  },
});

export const getDraftRoute = defineRoute({
  operationId: 'getFormDraft',
  method: 'get',
  path: '/v1/form-definitions/{definitionId}/draft',
  summary: 'Read the draft.',
  tags,
  responses: {
    200: { description: 'The draft, with its ETag.', schema: formDraftSchema },
    ...common,
  },
});

export const saveDraftRoute = defineRoute({
  operationId: 'saveFormDraft',
  method: 'put',
  path: '/v1/form-definitions/{definitionId}/draft',
  summary: 'Replace the draft (If-Match).',
  tags,
  responses: {
    200: { description: 'Saved.', schema: formDraftSchema },
    400: problem('The document cannot be stored.'),
    409: problem('The draft changed since it was read.'),
    422: problem('Text holds an amount.'),
    428: problem('If-Match is missing.'),
    ...common,
  },
});

export const lintDraftRoute = defineRoute({
  operationId: 'lintFormDraft',
  method: 'post',
  path: '/v1/form-definitions/{definitionId}/lint',
  summary: 'Run the publish checks on the draft without publishing.',
  tags,
  responses: { 200: { description: 'The report.', schema: lintReportSchema }, ...common },
});

export const publishDraftRoute = defineRoute({
  operationId: 'publishFormVersion',
  method: 'post',
  path: '/v1/form-definitions/{definitionId}/versions',
  summary: 'Publish the draft as the next version (If-Match, Idempotency-Key).',
  tags,
  responses: {
    201: { description: 'The published version.', schema: formVersionSchema },
    409: problem('The draft changed since it was read.'),
    422: problem('The definition fails the checks, or a second person must publish it.'),
    428: problem('If-Match is missing.'),
    ...common,
  },
});
