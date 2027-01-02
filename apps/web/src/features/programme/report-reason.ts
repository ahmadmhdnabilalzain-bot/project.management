/** The refusals of a file that have words of their own on this screen. */
const KNOWN = [
  'FILE_TOO_LARGE',
  'FILE_NOT_RECOGNISED',
  'FILE_UNSAFE',
  'FILE_ENCODING_UNKNOWN',
  'FILE_MALFORMED',
  'FILE_ROW_INVALID',
  'FILE_NO_PROJECT',
  'FILE_SEVERAL_PROJECTS',
  'PROGRAMME_IMPORT_WOULD_LOSE',
] as const;

export const reasonKey = (refusal: string) => {
  const known = KNOWN.find((code) => code === refusal);
  return known === undefined ? undefined : (`report.reason.${known}` as const);
};

/** Every warning a file or an import can carry; each has words of its own. */
export const WARNING_CODES = [
  'NOT_UTF8',
  'ACTIVITY_SKIPPED',
  'LINK_SKIPPED',
  'DURATION_ROUNDED',
  'DURATION_ELAPSED',
  'LAG_ROUNDED',
  'CONSTRAINT_UNSUPPORTED',
  'CONSTRAINT_SOFTENED',
  'CALENDAR_DEFAULTED',
  'CODE_NOT_KEPT',
  'MUST_FINISH_NOT_KEPT',
  'WBS_NOT_MATCHED',
  'ACTIVITY_REMOVED',
  'ARABIC_NAME_LOST',
  'RESPONSIBLE_COMPANY_LOST',
] as const;

/** What an import takes away: told as a loss to come until it is in, then as done. */
const LOSSES = ['ACTIVITY_REMOVED', 'ARABIC_NAME_LOST', 'RESPONSIBLE_COMPANY_LOST'] as const;

export const warningKey = (code: string, isApplied = false) => {
  const lost = isApplied ? LOSSES.find((one) => one === code) : undefined;
  if (lost !== undefined) return `report.done.${lost}` as const;
  const known = WARNING_CODES.find((one) => one === code);
  return known === undefined ? undefined : (`report.warning.${known}` as const);
};
