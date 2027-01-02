/** Bounds and closed lists of payment certificates (`docs/design/commercial.md`, C-7). */
export const CERTIFICATE_STATUSES = ['draft', 'issued'] as const;
export type CertificateStatus = (typeof CERTIFICATE_STATUSES)[number];

export const CERTIFICATE_LIST_MAX = 200;
export const CERTIFICATE_LINES_MAX = 2000;
/** Whole fils, well inside an exact integer. */
export const CERTIFICATE_AMOUNT_MAX = 9_000_000_000_000_000;
/** A cumulative quantity, as a bill of quantities holds one. */
export const CERTIFICATE_QUANTITY = /^\d{1,14}(\.\d{1,4})?$/;
