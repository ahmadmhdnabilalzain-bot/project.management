/**
 * Stable codes of answer validation (design forms-builder.md §3.2). The API reports them in
 * `errors[].code` under `VALIDATION_FAILED`. Each has English and Arabic text in the catalogue.
 */
export const ANSWER_CODES = {
  unknown: 'FIELD_UNKNOWN',
  invalid: 'FIELD_INVALID',
  tooLong: 'FIELD_TOO_LONG',
  outOfRange: 'FIELD_OUT_OF_RANGE',
  scale: 'FIELD_SCALE',
  inFuture: 'FIELD_IN_FUTURE',
  optionUnknown: 'FIELD_OPTION_UNKNOWN',
  optionRetired: 'FIELD_OPTION_RETIRED',
  selectionCount: 'FIELD_SELECTION_COUNT',
  attachmentCount: 'FIELD_ATTACHMENT_COUNT',
  notAllowed: 'FIELD_NOT_ALLOWED',
  required: 'FIELD_REQUIRED',
  noteRequired: 'FIELD_NOTE_REQUIRED',
  hidden: 'FIELD_HIDDEN',
  expression: 'FIELD_EXPRESSION',
  bidiControl: 'BIDI_CONTROL',
  rowsTooMany: 'ROWS_TOO_MANY',
  rowsTooFew: 'ROWS_TOO_FEW',
  rowDuplicate: 'ROW_ID_DUPLICATE',
  ruleFailed: 'RULE_FAILED',
  tooLarge: 'ANSWERS_TOO_LARGE',
  truncated: 'ISSUES_TRUNCATED',
} as const;

export type AnswerCode = (typeof ANSWER_CODES)[keyof typeof ANSWER_CODES];
