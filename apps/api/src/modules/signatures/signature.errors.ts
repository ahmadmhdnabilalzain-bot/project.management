import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const CONFLICT = 409;
const UNPROCESSABLE = 422;

/** Reasons a signature request is refused, each with its one problem code. */
export const SIGNATURE_REFUSALS = {
  referenceInvalid: { code: PROBLEM_CODES.referenceInvalid, status: UNPROCESSABLE },
  staleVersion: { code: PROBLEM_CODES.staleVersion, status: CONFLICT },
  subjectNotVisible: { code: PROBLEM_CODES.signatureSubjectNotVisible, status: UNPROCESSABLE },
} as const satisfies Record<string, { readonly code: ProblemCode; readonly status: number }>;

export type SignatureRefusal = keyof typeof SIGNATURE_REFUSALS;

export class SignatureRefusedError extends DomainError {
  constructor(refusal: SignatureRefusal, message: string) {
    const { code, status } = SIGNATURE_REFUSALS[refusal];
    super(code, status, message);
  }
}
