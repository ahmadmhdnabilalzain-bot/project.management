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
