/**
 * What the reading of a chosen file may cost. The file is untrusted: it is read away from the
 * page, in a worker that is ended when it takes too long.
 */
export const MAX_DXF_BYTES = 30 * 1024 * 1024;
export const MAX_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_WORDS = 20_000;
/** A longer run of text is not a title-block value. */
export const MAX_TEXT = 500;
/** More labels of one field than any sheet has: the field is then left empty. */
export const MAX_LABELS = 50;
export const READ_MS = 10_000;
export const PDF_MS = 20_000;
