import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { sha256Schema } from './decision-signature.js';
import { SIGNATURE_VERDICTS } from './verdict.js';

/**
 * Checking a signature after it was made (design `digital-signatures-basic.md` 5.4 and 11.1):
 * verify one signature, find the signatures behind a file, and take the evidence away to check
 * offline. Each needs `signature:verify` on a record the caller reads.
 */

export const signatureFindingSchema = z.object({
  /** A code of the verifier, such as `SEAL_INVALID`. */
  code: z.string(),
  severity: z.enum(['integrity', 'informational']),
  /** Names fields and kinds for whoever investigates, never what was signed. */
  detail: z.string(),
});
export type SignatureFinding = z.infer<typeof signatureFindingSchema>;

export const signatureVerificationSchema = z.object({
  signatureId: z.uuid(),
  verdict: z.enum(SIGNATURE_VERDICTS),
  findings: z.array(signatureFindingSchema),
  keyId: z.string().nullable(),
  verifiedAt: z.iso.datetime(),
  verifierVersion: z.string(),
});
export type SignatureVerification = z.infer<typeof signatureVerificationSchema>;

/**
 * The SHA-256 of the file to check. The browser computes it, so the file itself, which may be
 * anything a person was sent, never leaves their machine.
 */
export const signatureFileCheckRequestSchema = z.strictObject({ sha256: sha256Schema });
export type SignatureFileCheckRequest = z.infer<typeof signatureFileCheckRequestSchema>;

/**
 * How the file relates to a signature: `signed` is the very bytes that were signed, `source` the
 * upload the signed copy was made from, `generated` a document made from the decision (the
 * stamped drawing or the review sheet).
 */
export const SIGNATURE_FILE_RELATIONS = ['signed', 'source', 'generated'] as const;
export type SignatureFileRelation = (typeof SIGNATURE_FILE_RELATIONS)[number];

export const signatureFileMatchSchema = z.object({
  signatureId: z.uuid(),
  relation: z.enum(SIGNATURE_FILE_RELATIONS),
  recordType: z.string(),
  recordId: z.uuid(),
  ref: z.string(),
  signedAt: z.iso.datetime(),
});
export type SignatureFileMatch = z.infer<typeof signatureFileMatchSchema>;

/** No match means no signature the caller may read covers these bytes, and nothing more. */
export const signatureFileCheckSchema = z.object({
  matches: z.array(signatureFileMatchSchema),
  /** True when there are more matches than are listed. */
  truncated: z.boolean(),
});
export type SignatureFileCheck = z.infer<typeof signatureFileCheckSchema>;

/**
 * The offline evidence bundle, as `@pm/signature-core` builds and checks it. Its documents are
 * passed on verbatim: a changed byte would break the hashes it exists to prove.
 */
export const signatureEvidenceBundleSchema = z.object({
  v: z.literal(1),
  statement: z.unknown(),
  statementSha256: sha256Schema,
  envelope: z.unknown(),
  evidenceSha256: sha256Schema,
  sealSignature: z.string(),
  /** Newest first. Another company's signature is `withheld`: its login data stays with it. */
  chain: z.array(
    z.union([
      z.object({ envelope: z.unknown() }),
      z.object({
        withheld: z.object({
          position: z.int().positive(),
          evidenceSha256: sha256Schema,
          signedBy: z.string(),
          signedAt: z.iso.datetime(),
          note: z.string(),
        }),
      }),
    ]),
  ),
  publicKeys: z.array(
    z.object({
      kid: z.string(),
      publicKey: z.unknown(),
      status: z.enum(['active', 'retired', 'compromised']),
      retiredAt: z.string().nullable(),
      compromisedAt: z.string().nullable(),
    }),
  ),
  anchor: z.object({
    verdict: z.enum(['match', 'mismatch', 'missing']),
    evidenceSha256: sha256Schema,
  }),
});
export type SignatureEvidenceBundle = z.infer<typeof signatureEvidenceBundleSchema>;

const problemResponse = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const REFUSALS = {
  400: problemResponse('The path or the body is not valid.'),
  401: problemResponse('No authenticated caller.'),
  403: problemResponse('The caller may not check signatures, or take this evidence away.'),
  429: problemResponse('More than thirty checks by this person in a minute; see Retry-After.'),
} as const;

export const verifySignatureRoute = defineRoute({
  operationId: 'verifySignature',
  method: 'post',
  path: '/v1/projects/{projectId}/signatures/{signatureId}/verify',
  summary: 'Check one signature from its stored evidence',
  tags: ['signatures'],
  responses: {
    200: { description: 'The verdict and every finding.', schema: signatureVerificationSchema },
    ...REFUSALS,
    404: problemResponse('No such signature, or not one the caller may read.'),
  },
});

export const verifySignedFileRoute = defineRoute({
  operationId: 'verifySignedFile',
  method: 'post',
  path: '/v1/projects/{projectId}/signatures/verify-file',
  summary: 'Find the signatures that cover a file, by its SHA-256',
  tags: ['signatures'],
  responses: {
    200: { description: 'The signatures the caller may read.', schema: signatureFileCheckSchema },
    ...REFUSALS,
  },
});

export const getSignatureEvidenceRoute = defineRoute({
  operationId: 'getSignatureEvidenceBundle',
  method: 'get',
  path: '/v1/projects/{projectId}/signatures/{signatureId}/evidence-bundle',
  summary: 'Download the evidence of a signature, to check it offline',
  tags: ['signatures'],
  responses: {
    200: { description: 'The evidence bundle.', schema: signatureEvidenceBundleSchema },
    ...REFUSALS,
    404: problemResponse('No such signature, or not one the caller may read.'),
    422: problemResponse(
      'The evidence would include a step the caller may not read, or the stored evidence is damaged.',
    ),
  },
});

export const SIGNATURE_CHECKING_ROUTES = [
  verifySignatureRoute,
  verifySignedFileRoute,
  getSignatureEvidenceRoute,
] as const;
