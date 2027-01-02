/** Problem codes of payment certificates. Each is `422`. No message repeats a figure. */
export const CERTIFICATES_PROBLEM_CODES = {
  /** Only the contractor of a main contract raises its certificate. */
  certificateContractInvalid: 'CERTIFICATE_CONTRACT_INVALID',
  /** The bill is not the company's bill of this contract. */
  certificateBillInvalid: 'CERTIFICATE_BILL_INVALID',
  /** The contract has no value entered in the register yet. */
  certificateSumMissing: 'CERTIFICATE_SUM_MISSING',
  /** One draft at a time for one contract. */
  certificateDraftExists: 'CERTIFICATE_DRAFT_EXISTS',
  certificateIssued: 'CERTIFICATE_ISSUED',
  /** A line does not belong to the certificate, or states the wrong kind of progress. */
  certificateLineInvalid: 'CERTIFICATE_LINE_INVALID',
  /** Work is claimed on an item that has no price. */
  certificateItemUnpriced: 'CERTIFICATE_ITEM_UNPRICED',
  /** The figures cannot be valued together. */
  certificateFiguresInvalid: 'CERTIFICATE_FIGURES_INVALID',
} as const;

export type CertificatesProblemCode =
  (typeof CERTIFICATES_PROBLEM_CODES)[keyof typeof CERTIFICATES_PROBLEM_CODES];

export const CERTIFICATES_PROBLEM_STATUS: Readonly<Record<CertificatesProblemCode, number>> =
  Object.fromEntries(
    Object.values(CERTIFICATES_PROBLEM_CODES).map((code) => [code, 422]),
  ) as Record<CertificatesProblemCode, number>;
