/** What a check of the stored evidence says, worst first (signatures design 5.4). */
export const SIGNATURE_VERDICTS = [
  'invalid',
  'revoked',
  'superseded',
  'indeterminate',
  'valid',
] as const;
export type SignatureVerdict = (typeof SIGNATURE_VERDICTS)[number];
