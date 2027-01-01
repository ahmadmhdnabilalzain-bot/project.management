import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/** The attachment does not exist or the caller may not see it: indistinguishable on purpose (D-04). */
export class AttachmentNotFoundError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.notFound, 404, 'The attachment was not found.');
  }
}

/** The request names a record the caller cannot attach to. Ids in a body answer 422 (leader ruling). */
export class AttachmentRecordInvalidError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.referenceInvalid,
      422,
      'The record does not exist or you cannot attach files to it.',
    );
  }
}

export class AttachmentContentTypeNotAllowedError extends DomainError {
  constructor(contentType: string) {
    super(
      PROBLEM_CODES.attachmentTypeNotAccepted,
      415,
      `Files of type "${contentType}" are not accepted.`,
    );
  }
}

export class AttachmentTooLargeError extends DomainError {
  constructor(maxSizeBytes: number) {
    super(
      PROBLEM_CODES.payloadTooLarge,
      413,
      `Files larger than ${String(maxSizeBytes)} bytes are not accepted.`,
    );
  }
}

export class AttachmentFilenameInvalidError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.validationFailed,
      422,
      'The filename is empty or contains only unsupported characters.',
    );
  }
}

/** `complete` was called before the client's PUT arrived. The client may upload and retry. */
export class AttachmentUploadIncompleteError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.uploadIncomplete,
      422,
      'No uploaded file was found. Upload it, then confirm again.',
    );
  }
}

/** The uploaded object does not match what was declared; the attachment is now rejected. */
export class AttachmentUploadContentMismatchError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.uploadContentMismatch,
      422,
      'The uploaded file does not match what was declared and was rejected.',
    );
  }
}

export class AttachmentMediaTooLongError extends DomainError {
  constructor(maxSeconds: number) {
    super(
      PROBLEM_CODES.attachmentMediaTooLong,
      422,
      `The recording is longer than ${String(maxSeconds / 60)} minutes and was refused.`,
    );
  }
}

export class AttachmentMediaUnreadableError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.attachmentMediaUnreadable,
      422,
      'The recording cannot be checked and was refused. Send the file as the phone saved it.',
    );
  }
}

export class AttachmentPhotoUnreadableError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.attachmentPhotoUnreadable,
      422,
      'The photo cannot be checked and was refused. Send the file as the phone saved it.',
    );
  }
}

/** The file is locked with a password, so no scan can say what it holds. It is refused. */
export class AttachmentEncryptedError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.attachmentEncrypted,
      422,
      'The file is protected with a password, so it cannot be checked and was refused. Remove the password and upload it again.',
    );
  }
}

/** Storage failed or timed out. The cause (provider error) is logged, never returned. */
export class AttachmentStorageUnavailableError extends DomainError {
  constructor(options?: { readonly cause?: unknown }) {
    super(
      PROBLEM_CODES.serviceUnavailable,
      503,
      'File storage is temporarily unavailable. Try again shortly.',
      options,
    );
  }
}

/** Another request is confirming this attachment right now. */
export class AttachmentCompletionBusyError extends DomainError {
  constructor(readonly retryAfterSeconds: number) {
    super(
      PROBLEM_CODES.rateLimited,
      429,
      'This file is already being confirmed. Try again shortly.',
    );
  }
}

/** This process is already checking as many large files as it may. */
export class AttachmentCompletionCapacityError extends DomainError {
  constructor(readonly retryAfterSeconds: number) {
    super(
      PROBLEM_CODES.serviceUnavailable,
      503,
      'Too many large files are being checked. Try again shortly.',
    );
  }
}

/** A concurrent change won the race and the request cannot be applied. Safe to retry. */
export class AttachmentConcurrentChangeError extends DomainError {
  constructor() {
    super(
      PROBLEM_CODES.attachmentStateChanged,
      422,
      'The attachment changed while processing. Try again.',
    );
  }
}

/** The parent record takes no more files, for example a submitted revision. */
export class AttachmentRecordClosedError extends DomainError {
  constructor() {
    super(PROBLEM_CODES.attachmentRecordClosed, 422, 'The record no longer takes files.');
  }
}

/** The record type is not registered for attachments, or the registry refused it. A programming error. */
export class AttachmentRecordTypeNotRegisteredError extends Error {
  constructor(recordType: string) {
    super(`Record type "${recordType}" is not registered for attachments.`);
    this.name = 'AttachmentRecordTypeNotRegisteredError';
  }
}
