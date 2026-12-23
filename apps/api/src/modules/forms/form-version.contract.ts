import {
  defineRoute,
  moneyFreeText,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { z } from 'zod';
import { FORM_VERSION_STATUSES } from './persistence/schema/form-templates.schema.js';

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

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['form-versions'] as const;
const common = {
  401: problem('Authentication is required.'),
  403: problem('The role does not allow this.'),
  404: problem('No such version.'),
};
const statusChange = {
  200: { description: 'The version with its new status.', schema: formVersionSchema },
  400: problem('A reason is required.'),
  422: problem('The status does not allow this, or the reason holds an amount.'),
  ...common,
};

export const getVersionRoute = defineRoute({
  operationId: 'getFormVersion',
  method: 'get',
  path: '/v1/form-versions/{versionId}',
  summary: 'Read one published version.',
  tags,
  responses: { 200: { description: 'The version.', schema: formVersionSchema }, ...common },
});

export const retireVersionRoute = defineRoute({
  operationId: 'retireFormVersion',
  method: 'post',
  path: '/v1/form-versions/{versionId}/retire',
  summary: 'Retire a published version, with a reason.',
  tags,
  idempotency: 'required',
  responses: statusChange,
});

export const revokeVersionRoute = defineRoute({
  operationId: 'revokeFormVersion',
  method: 'post',
  path: '/v1/form-versions/{versionId}/revoke',
  summary: 'Revoke a version that is wrong, with a reason. Final.',
  tags,
  idempotency: 'required',
  responses: statusChange,
});
