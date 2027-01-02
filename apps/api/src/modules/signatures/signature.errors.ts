import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const CONFLICT = 409;
const UNPROCESSABLE = 422;
const NOT_FOUND = 404;
const UNAVAILABLE = 503;

/** Reasons a signature request is refused, each with its one problem code. */
export const SIGNATURE_REFUSALS = {
  alreadyRevoked: { code: PROBLEM_CODES.signatureAlreadyRevoked, status: UNPROCESSABLE },
  challengeExpired: { code: PROBLEM_CODES.signatureChallengeExpired, status: UNPROCESSABLE },
  challengeUsed: { code: PROBLEM_CODES.signatureChallengeUsed, status: UNPROCESSABLE },
  evidenceDamaged: { code: PROBLEM_CODES.signatureEvidenceDamaged, status: UNPROCESSABLE },
  keyUnavailable: { code: PROBLEM_CODES.signatureKeyUnavailable, status: UNAVAILABLE },
  notFound: { code: PROBLEM_CODES.notFound, status: NOT_FOUND },
  referenceInvalid: { code: PROBLEM_CODES.referenceInvalid, status: UNPROCESSABLE },
  staleVersion: { code: PROBLEM_CODES.staleVersion, status: CONFLICT },
  subjectNotVisible: { code: PROBLEM_CODES.signatureSubjectNotVisible, status: UNPROCESSABLE },
} as const satisfies Record<string, { readonly code: ProblemCode; readonly status: number }>;

export type SignatureRefusal = keyof typeof SIGNATURE_REFUSALS;

export class SignatureRefusedError extends DomainError {
  constructor(refusal: SignatureRefusal, message: string, options?: { readonly cause: unknown }) {
    const { code, status } = SIGNATURE_REFUSALS[refusal];
    super(code, status, message);
    if (options !== undefined) this.cause = options.cause;
  }
}

/** 429 with how long to wait; the controller turns `retryAfterSeconds` into the header. */
export class SigningRateLimitedError extends DomainError {
  constructor(readonly retryAfterSeconds: number) {
    super(PROBLEM_CODES.rateLimited, 429, 'Too many signing requests. Try again shortly.');
  }
}
