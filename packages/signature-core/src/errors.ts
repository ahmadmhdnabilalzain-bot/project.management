/**
 * Stable machine-readable codes for programmer errors raised by this package.
 * A bad signature is never one of these: the verifier reports it as a finding.
 */
export type SignatureCoreErrorCode =
  | 'CANONICALIZATION_FAILED'
  | 'STATEMENT_INVALID'
  | 'ENVELOPE_INVALID'
  | 'INTENT_UNKNOWN'
  | 'BUNDLE_INVALID'
  | 'LOOKUP_VALUE_INVALID'
  | 'SEAL_SIGNING_FAILED';

export class SignatureCoreError extends Error {
  readonly code: SignatureCoreErrorCode;

  constructor(code: SignatureCoreErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SignatureCoreError';
    this.code = code;
  }
}
