import type { TextSourceType } from './protocol.js';

const SOURCE_TYPES: Readonly<Record<string, TextSourceType>> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

/** How the text of a file of this content type is read; `undefined` when it is not. */
export const textSourceTypeOf = (contentType: string): TextSourceType | undefined =>
  SOURCE_TYPES[contentType];
