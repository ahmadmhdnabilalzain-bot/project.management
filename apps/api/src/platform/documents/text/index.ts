export { PIECE_CHARS, piecesOf } from './pieces.js';
export { OFFICE_CONTENT_TYPES, textSourceTypeOf } from './source-types.js';
export { createTextReader, DEFAULT_TEXT_LIMITS, TextReadError } from './reader.js';
export type { TextReader, TextReaderOptions } from './reader.js';
export type {
  DocumentText,
  PageText,
  TextLimits,
  TextReadErrorCode,
  TextSourceType,
} from './protocol.js';
