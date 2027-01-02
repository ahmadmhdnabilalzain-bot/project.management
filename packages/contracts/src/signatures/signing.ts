import { z } from 'zod';
import { clauseReasonsSchema } from '../document-control/offers.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { decisionCommentSchema } from '../workflow/decision.js';
import { WORKFLOW_DECISION_OUTCOMES } from '../workflow/vocabulary.js';
import { sha256Schema } from './decision-signature.js';

/**
 * Signing a step decision (design `digital-signatures-basic.md` sections 3 and 11). The client
 * asks for a challenge, signs in again when told to, and sends the challenge id with the decision:
 * there is no route that signs a step without deciding it (RULINGS §25).
 */

/** The acts a signature can stand for on a step. The server holds the text of each. */
export const DECISION_INTENT_CODES = [
  'approve_record',
  'reject_record',
  'return_record',
  'certify',
  'countersign',
  'authorise_permit',
] as const;

const keyToken = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

export const signatureChallengeRequestSchema = z.strictObject({
  recordType: keyToken,
  recordId: z.uuid(),
  stepId: z.uuid(),
  intentCode: z.enum(DECISION_INTENT_CODES),
  outcome: z.enum(WORKFLOW_DECISION_OUTCOMES),
  comment: decisionCommentSchema.optional(),
  resubmissionDueOn: z.iso.date().optional(),
  /** What is answered about an offer, which the decision must then repeat. */
  clauseReasons: clauseReasonsSchema.optional(),
  acceptEqual: z.boolean().optional(),
});
export type SignatureChallengeRequest = z.infer<typeof signatureChallengeRequestSchema>;

export const signatureChallengeResponseSchema = z.object({
  challengeId: z.uuid(),
  /** The record's own reference, such as `SUB-0012`. */
  ref: z.string(),
  subjectSha256: sha256Schema,
  intent: z.object({
    code: z.enum(DECISION_INTENT_CODES),
    version: z.int().positive(),
    textEn: z.string(),
    textAr: z.string(),
  }),
  outcome: z.enum(WORKFLOW_DECISION_OUTCOMES),
  comment: z.string().nullable(),
  /** The date fixed for sending the record again, which is part of what is signed. */
  resubmissionDueOn: z.iso.date().nullable(),
  /** Present when answers about an offer are part of what is signed. */
  clauseReasons: clauseReasonsSchema.optional(),
  acceptEqual: z.boolean().optional(),
  /** The revision signed, for a record that has revisions. */
  revisionNo: z.int().nullable(),
  /** The record's title as signed, for a record that has one. */
  title: z.object({ en: z.string().nullable(), ar: z.string().nullable() }).nullable(),
  files: z.array(
    z.object({
      documentVersionId: z.uuid(),
      role: z.string(),
      sha256: sha256Schema,
      /** The name the file was uploaded under. */
      fileName: z.string().nullable(),
    }),
  ),
  signer: z.object({
    nameEn: z.string(),
    nameAr: z.string().nullable(),
    /** The role the signature is made in. */
    roleKey: z.string(),
  }),
  expiresAt: z.iso.datetime(),
});
export type SignatureChallengeResponse = z.infer<typeof signatureChallengeResponseSchema>;

const problemResponse = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const createSignatureChallengeRoute = defineRoute({
  operationId: 'createSignatureChallenge',
  method: 'post',
  path: '/v1/projects/{projectId}/signatures/challenges',
  summary: 'Fix what is about to be signed for a step decision (If-Match: the record version)',
  tags: ['signatures'],
  responses: {
    201: { description: 'What the signer is shown.', schema: signatureChallengeResponseSchema },
    400: problemResponse('The path, a header or the body is not valid.'),
    401: problemResponse('No authenticated caller, or a fresh sign-in is needed.'),
    403: problemResponse('The caller may see the step but not sign it.'),
    404: problemResponse('No such step, or not one the caller may see.'),
    409: problemResponse('The record changed since the caller read it.'),
    422: problemResponse('A rule refuses the signature.'),
    428: problemResponse('If-Match is missing.'),
    429: problemResponse(
      'More than ten signing requests by this person in a minute; see Retry-After.',
    ),
    503: problemResponse('Signing is not fully connected on this installation.'),
  },
});

export const SIGNATURE_ROUTES = [createSignatureChallengeRoute] as const;
