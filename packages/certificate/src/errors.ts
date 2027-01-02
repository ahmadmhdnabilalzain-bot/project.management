export type CertificateErrorCode =
  'NEGATIVE' | 'NOT_WHOLE' | 'RATE' | 'CONTRACT_SUM' | 'GROSS_NEGATIVE' | 'ADVANCE_THRESHOLDS';

/** The input cannot be valued. It names the figure and never its value: amounts are private. */
export class CertificateError extends Error {
  override readonly name = 'CertificateError';

  constructor(
    readonly code: CertificateErrorCode,
    readonly field: string,
  ) {
    super(`${code}: ${field}`);
  }
}
