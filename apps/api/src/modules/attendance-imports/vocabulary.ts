/** Closed lists of attendance imports (design `docs/design/06-site-attendance.md` sections 2.8, 5.4). */
export const IMPORT_STATUSES = ['pending_cosign', 'approved', 'rejected'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];
