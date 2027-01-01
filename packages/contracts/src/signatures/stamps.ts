import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { typedLine } from '../typed-line.js';

/**
 * The register of a company's stamps (design `digital-signatures-basic.md` section 9). Only the
 * company that owns a stamp reads or changes it; no other company is given this register.
 */

export const STAMP_PURPOSES = ['submission', 'review'] as const;
export type StampPurpose = (typeof STAMP_PURPOSES)[number];
export const STAMP_STATUSES = ['draft', 'active', 'revoked'] as const;
export const STAMP_VERSION_STATUSES = ['current', 'retired', 'revoked'] as const;
export const STAMP_REVOKE_REASONS = ['retired', 'replaced', 'compromised'] as const;

/** The largest stamp image taken (design section 9.3). */
export const MAX_STAMP_IMAGE_BYTES = 512_000;
/** The longest base64 text of such an image. */
export const MAX_STAMP_IMAGE_BASE64 = Math.ceil(MAX_STAMP_IMAGE_BYTES / 3) * 4;

const lines = {
  textEn: typedLine(200),
  textAr: typedLine(200),
  /** A PNG, as base64 without a `data:` prefix. */
  imageBase64: z.base64().min(1).max(MAX_STAMP_IMAGE_BASE64),
};

export const createStampSchema = z.strictObject({
  purpose: z.enum(STAMP_PURPOSES),
  name: typedLine(120),
  ...lines,
});
export type CreateStamp = z.infer<typeof createStampSchema>;

export const addStampVersionSchema = z.strictObject(lines);
export type AddStampVersion = z.infer<typeof addStampVersionSchema>;

export const authoriseSignatorySchema = z.strictObject({
  userId: z.uuid(),
  roleLabel: typedLine(80),
});
export type AuthoriseSignatory = z.infer<typeof authoriseSignatorySchema>;

export const revokeStampSchema = z.strictObject({
  reason: z.enum(STAMP_REVOKE_REASONS),
  /** From when the stamp is not to be trusted. Only `compromised` may name a past time. */
  effectiveFrom: z.iso.datetime().optional(),
});
export type RevokeStamp = z.infer<typeof revokeStampSchema>;

const revocationSchema = z.object({
  reason: z.enum(STAMP_REVOKE_REASONS),
  effectiveFrom: z.iso.datetime(),
});

export const stampSchema = z.object({
  id: z.uuid(),
  purpose: z.enum(STAMP_PURPOSES),
  name: z.string(),
  status: z.enum(STAMP_STATUSES),
  /** Set while one administrator has asked to revoke the whole stamp and another has not agreed. */
  revocationRequested: revocationSchema.extend({ byUserId: z.uuid(), byName: z.string() }).nullable(),
  revocation: revocationSchema.nullable(),
  versions: z.array(
    z.object({
      versionNo: z.int().positive(),
      status: z.enum(STAMP_VERSION_STATUSES),
      textEn: z.string(),
      textAr: z.string(),
      imageSha256: z.string(),
      createdAt: z.iso.datetime(),
      revocation: revocationSchema.nullable(),
    }),
  ),
  /** The people who may apply it now. */
  signatories: z.array(
    z.object({
      userId: z.uuid(),
      name: z.string(),
      roleLabel: z.string(),
      validFrom: z.iso.datetime(),
      authorisedByName: z.string(),
    }),
  ),
  rowVersion: z.int().positive(),
});
export type Stamp = z.infer<typeof stampSchema>;

export const stampListSchema = z.object({ items: z.array(stampSchema) });
export type StampList = z.infer<typeof stampListSchema>;

/** The members of the company, from whom a signatory is chosen. */
export const stampCandidatesSchema = z.object({
  items: z.array(z.object({ userId: z.uuid(), name: z.string() })),
});
export type StampCandidates = z.infer<typeof stampCandidatesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['signatures'];
const STAMPS = '/v1/org-stamps';
const STAMP = `${STAMPS}/{stampId}`;
const one = { description: 'The stamp.', schema: stampSchema };
const versioned = { 409: problem('STALE_VERSION.'), 428: problem('PRECONDITION_REQUIRED.') };
const image = problem('STAMP_IMAGE_INVALID, or STAMP_STATE_INVALID.');
const unscanned = problem('SERVICE_UNAVAILABLE: the file could not be scanned.');
const signInAgain = problem('STEP_UP_REQUIRED.');

const change = (operationId: string, path: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path,
    summary,
    tags,
    responses: {
      200: one,
      401: signInAgain,
      422: problem('STAMP_STATE_INVALID or STAMP_NEEDS_SIGNATORY.'),
      ...versioned,
    },
  });

export const stampRoutes = {
  list: defineRoute({
    operationId: 'listOrgStamps',
    method: 'get',
    path: STAMPS,
    summary: 'The stamps of the acting company',
    tags,
    responses: { 200: { description: 'Newest first.', schema: stampListSchema } },
  }),
  candidates: defineRoute({
    operationId: 'listOrgStampCandidates',
    method: 'get',
    path: '/v1/org-stamp-candidates',
    summary: 'The people of the acting company who may be made signatories',
    tags,
    responses: { 200: { description: 'By name.', schema: stampCandidatesSchema } },
  }),
  get: defineRoute({
    operationId: 'getOrgStamp',
    method: 'get',
    path: STAMP,
    summary: 'One stamp with its versions and signatories',
    tags,
    responses: { 200: one },
  }),
  image: defineRoute({
    operationId: 'getOrgStampImage',
    method: 'get',
    path: `${STAMP}/versions/{versionNo}/image`,
    summary: 'The image of one version',
    tags,
    responses: { 200: { description: 'A PNG.', schema: z.string(), contentType: 'image/png' } },
  }),
  create: defineRoute({
    operationId: 'createOrgStamp',
    method: 'post',
    path: STAMPS,
    summary: 'Create a draft stamp with its first version',
    tags,
    responses: {
      201: one,
      409: problem('STAMP_PURPOSE_TAKEN.'),
      422: image,
      503: unscanned,
    },
  }),
  addVersion: defineRoute({
    operationId: 'addOrgStampVersion',
    method: 'post',
    path: `${STAMP}/versions`,
    summary: 'Add a version; the one before it is retired',
    tags,
    responses: { 200: one, 401: signInAgain, 422: image, 503: unscanned, ...versioned },
  }),
  activate: change('activateOrgStamp', `${STAMP}/activate`, 'Put a draft stamp into use'),
  revoke: change(
    'revokeOrgStamp',
    `${STAMP}/revoke`,
    'Ask to revoke a stamp; a second administrator confirms by asking too',
  ),
  revokeVersion: change(
    'revokeOrgStampVersion',
    `${STAMP}/versions/{versionNo}/revoke`,
    'Revoke one version',
  ),
  authorise: defineRoute({
    operationId: 'authoriseOrgStampSignatory',
    method: 'post',
    path: `${STAMP}/signatories`,
    summary: 'Authorise a person to apply the stamp',
    tags,
    responses: {
      200: one,
      403: problem('FORBIDDEN: nobody authorises themselves.'),
      422: problem('REFERENCE_INVALID or STAMP_STATE_INVALID.'),
      ...versioned,
    },
  }),
  removeSignatory: defineRoute({
    operationId: 'removeOrgStampSignatory',
    method: 'delete',
    path: `${STAMP}/signatories/{userId}`,
    summary: 'End a person’s authority to apply the stamp',
    tags,
    responses: { 200: one, 422: problem('STAMP_STATE_INVALID.'), ...versioned },
  }),
} as const;

export const STAMP_ROUTES = Object.values(stampRoutes);
