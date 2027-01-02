import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/**
 * Revoking a signature (design `digital-signatures-basic.md` 6). Revocation is for a fault of the
 * evidence, never for changing what was decided: a mistake is fixed by a new version and a new
 * signature. There is no free text: a record every party reads holds none.
 */
export const REVOCATION_REASONS = [
  'signed_in_error',
  'account_compromised',
  'authority_withdrawn',
  'fraud_suspected',
] as const;
export type RevocationReason = (typeof REVOCATION_REASONS)[number];

export const revokeSignatureRequestSchema = z.strictObject({
  reasonCode: z.enum(REVOCATION_REASONS),
});
export type RevokeSignatureRequest = z.infer<typeof revokeSignatureRequestSchema>;

/**
 * `awaiting_second_person`: nothing is revoked yet. Another person of the signer's company who may
 * revoke has to ask for the same, with the same reason.
 */
export const signatureRevocationSchema = z.object({
  signatureId: z.uuid(),
  status: z.enum(['revoked', 'awaiting_second_person']),
  reasonCode: z.enum(REVOCATION_REASONS),
  revokedAt: z.iso.datetime().nullable(),
});
export type SignatureRevocation = z.infer<typeof signatureRevocationSchema>;

const problemResponse = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const revokeSignatureRoute = defineRoute({
  operationId: 'revokeSignature',
  method: 'post',
  path: '/v1/projects/{projectId}/signatures/{signatureId}/revoke',
  summary: 'Revoke a signature of your own company, or ask for a second person to',
  tags: ['signatures'],
  responses: {
    200: {
      description: 'Revoked, or waiting for a second person.',
      schema: signatureRevocationSchema,
    },
    400: problemResponse('The path or the body is not valid.'),
    401: problemResponse(
      'No authenticated caller, or no fresh sign-in with a second factor (STEP_UP_REQUIRED).',
    ),
    403: problemResponse(
      'The caller may not revoke, is the signer, or is of another company than the signer.',
    ),
    404: problemResponse('No such signature, or not one the caller may read.'),
    422: problemResponse('The signature is revoked already.'),
    503: problemResponse('The key store cannot seal, so nothing was recorded.'),
  },
});
