import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/** Form templates: a company's library of definitions, their drafts and published versions. */

export const FORM_KEY_PATTERN = /^[a-z][a-z0-9_.]{0,63}$/;
export const FORM_VERSION_STATUSES = ['published', 'retired', 'revoked'] as const;

/** The list envelope of the API conventions (§2.1). The cursor is the key of the last item. */
export const listPageSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
  });

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const MAX_REASON_CHARS = 500;

export const versionIdParamSchema = z.uuid();

export const versionReasonRequestSchema = z.strictObject({
  reason: moneyFreeText(
    z
      .string()
      .trim()
      .min(1)
      .max(MAX_REASON_CHARS)
      .refine((value) => value.isWellFormed() && !/\p{Cc}/u.test(value), 'must be plain text'),
  ),
});
export type VersionReasonRequest = z.infer<typeof versionReasonRequestSchema>;

export const formVersionSummarySchema = z.object({
  id: z.uuid(),
  definitionId: z.uuid(),
  number: z.number().int(),
  status: z.enum(FORM_VERSION_STATUSES),
  /** `sha256:<hex>` of the normalised definition (design forms-builder §3.3). */
  documentSha256: z.string(),
  publishedAt: z.iso.datetime(),
});
export type FormVersionSummaryResponse = z.infer<typeof formVersionSummarySchema>;

export const formVersionSchema = formVersionSummarySchema.extend({
  document: z.record(z.string(), z.unknown()),
  dslSchema: z.number().int(),
  statusReason: z.string().nullable(),
  retiredAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
});
export type FormVersionResponse = z.infer<typeof formVersionSchema>;

const versionTags = ['form-versions'] as const;
const versionCommon = {
  401: problem('Authentication is required.'),
  403: problem('The role does not allow this.'),
  404: problem('No such version.'),
};
const statusChange = {
  200: { description: 'The version with its new status.', schema: formVersionSchema },
  400: problem('A reason is required.'),
  422: problem('The status does not allow this, or the reason holds an amount.'),
  ...versionCommon,
};

export const MAX_DEFINITION_LIST_LIMIT = 100;
export const DEFAULT_DEFINITION_LIST_LIMIT = 50;

export const definitionIdParamSchema = z.uuid();

export const listDefinitionsQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_DEFINITION_LIST_LIMIT)
    .default(DEFAULT_DEFINITION_LIST_LIMIT),
  /** The key of the last item of the previous page. */
  cursor: z.string().regex(FORM_KEY_PATTERN).optional(),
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

/** A row of the library: what a person needs to pick a template out. */
export const formDefinitionListItemSchema = formDefinitionSchema.extend({
  /** Of the draft, or of the newest version where there is no draft. Empty while unwritten. */
  title: z.object({ en: z.string(), ar: z.string() }),
  /** The newest version and where it stands; null before the first publish. */
  latestVersion: z
    .object({ number: z.number().int(), status: z.enum(FORM_VERSION_STATUSES) })
    .nullable(),
});
export type FormDefinitionListItem = z.infer<typeof formDefinitionListItemSchema>;

export const definitionListSchema = listPageSchema(formDefinitionListItemSchema);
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

const definitionTags = ['form-definitions'] as const;
const definitionCommon = {
  401: problem('Authentication is required.'),
  403: problem('The role does not allow this.'),
  404: problem('No such definition.'),
};

export const getVersionRoute = defineRoute({
  operationId: 'getFormVersion',
  method: 'get',
  path: '/v1/form-versions/{versionId}',
  summary: 'Read one published version.',
  tags: versionTags,
  responses: { 200: { description: 'The version.', schema: formVersionSchema }, ...versionCommon },
});

export const retireVersionRoute = defineRoute({
  operationId: 'retireFormVersion',
  method: 'post',
  path: '/v1/form-versions/{versionId}/retire',
  summary: 'Retire a published version, with a reason.',
  tags: versionTags,
  idempotency: 'required',
  responses: statusChange,
});

export const revokeVersionRoute = defineRoute({
  operationId: 'revokeFormVersion',
  method: 'post',
  path: '/v1/form-versions/{versionId}/revoke',
  summary: 'Revoke a version that is wrong, with a reason. Final.',
  tags: versionTags,
  idempotency: 'required',
  responses: statusChange,
});

export const listDefinitionsRoute = defineRoute({
  operationId: 'listFormDefinitions',
  method: 'get',
  path: '/v1/form-definitions',
  summary: 'List the form definitions of the tenant.',
  tags: definitionTags,
  responses: {
    200: { description: 'One page, ordered by key.', schema: definitionListSchema },
    400: problem('Invalid query.'),
    ...definitionCommon,
  },
});

export const createDefinitionRoute = defineRoute({
  operationId: 'createFormDefinition',
  method: 'post',
  path: '/v1/form-definitions',
  summary: 'Create a form definition with its first draft (Idempotency-Key).',
  tags: definitionTags,
  responses: {
    201: { description: 'Created.', schema: formDefinitionSchema },
    400: problem('The document cannot be stored.'),
    422: problem('Text holds an amount, the key is taken, or the idempotency key was reused.'),
    ...definitionCommon,
  },
});

export const getDefinitionRoute = defineRoute({
  operationId: 'getFormDefinition',
  method: 'get',
  path: '/v1/form-definitions/{definitionId}',
  summary: 'Read a definition and its versions.',
  tags: definitionTags,
  responses: {
    200: { description: 'The definition.', schema: formDefinitionDetailSchema },
    ...definitionCommon,
  },
});

export const getDraftRoute = defineRoute({
  operationId: 'getFormDraft',
  method: 'get',
  path: '/v1/form-definitions/{definitionId}/draft',
  summary: 'Read the draft.',
  tags: definitionTags,
  responses: {
    200: { description: 'The draft, with its ETag.', schema: formDraftSchema },
    ...definitionCommon,
  },
});

export const saveDraftRoute = defineRoute({
  operationId: 'saveFormDraft',
  method: 'put',
  path: '/v1/form-definitions/{definitionId}/draft',
  summary: 'Replace the draft (If-Match).',
  tags: definitionTags,
  responses: {
    200: { description: 'Saved.', schema: formDraftSchema },
    400: problem('The document cannot be stored.'),
    409: problem('The draft changed since it was read.'),
    422: problem('Text holds an amount.'),
    428: problem('If-Match is missing.'),
    ...definitionCommon,
  },
});

export const lintDraftRoute = defineRoute({
  operationId: 'lintFormDraft',
  method: 'post',
  path: '/v1/form-definitions/{definitionId}/lint',
  summary: 'Run the publish checks on the draft without publishing.',
  tags: definitionTags,
  responses: { 200: { description: 'The report.', schema: lintReportSchema }, ...definitionCommon },
});

export const publishDraftRoute = defineRoute({
  operationId: 'publishFormVersion',
  method: 'post',
  path: '/v1/form-definitions/{definitionId}/versions',
  summary: 'Publish the draft as the next version (If-Match, Idempotency-Key).',
  tags: definitionTags,
  responses: {
    201: { description: 'The published version.', schema: formVersionSchema },
    409: problem('The draft changed since it was read.'),
    422: problem('The definition fails the checks, or a second person must publish it.'),
    428: problem('If-Match is missing.'),
    ...definitionCommon,
  },
});
