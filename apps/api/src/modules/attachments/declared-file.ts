import {
  AttachmentContentTypeNotAllowedError,
  AttachmentFilenameInvalidError,
  AttachmentTooLargeError,
} from './attachment.errors.js';
import { normaliseContentType, normaliseFilename } from './attachment-filename.js';

/** What an uploader says about the file, before any byte is sent. */
export interface DeclaredFile {
  readonly filename: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

export interface FileLimits {
  readonly allowedContentTypes: readonly string[];
  readonly maxSizeBytes: number;
}

/** The declaration in the form it is stored, or the error that says what is wrong with it. */
export function checkDeclaredFile(limits: FileLimits, file: DeclaredFile): DeclaredFile {
  const contentType = normaliseContentType(file.contentType);
  if (contentType === undefined || !limits.allowedContentTypes.includes(contentType)) {
    throw new AttachmentContentTypeNotAllowedError(file.contentType.slice(0, 100));
  }
  if (file.sizeBytes > limits.maxSizeBytes) {
    throw new AttachmentTooLargeError(limits.maxSizeBytes);
  }
  const filename = normaliseFilename(file.filename);
  if (filename === undefined) {
    throw new AttachmentFilenameInvalidError();
  }
  return { filename, contentType, sizeBytes: file.sizeBytes };
}
