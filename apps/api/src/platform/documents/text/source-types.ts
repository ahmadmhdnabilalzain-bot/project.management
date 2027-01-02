import type { TextSourceType } from './protocol.js';

const SOURCE_TYPES: Readonly<Record<string, TextSourceType>> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

/** How the text of a file of this content type is read; `undefined` when it is not. */
export const textSourceTypeOf = (contentType: string): TextSourceType | undefined =>
  SOURCE_TYPES[contentType];

/** The types read from the upload itself; a PDF is read from its canonical copy. */
export const OFFICE_CONTENT_TYPES: readonly string[] = Object.keys(SOURCE_TYPES).filter(
  (contentType) => SOURCE_TYPES[contentType] !== 'pdf',
);
