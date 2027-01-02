import { describe, expect, it } from 'vitest';
import type { DomainError } from '../../platform/errors/domain-error.js';
import {
  AttachmentConcurrentChangeError,
  AttachmentContentTypeNotAllowedError,
  AttachmentNotFoundError,
  AttachmentRecordInvalidError,
  AttachmentTooLargeError,
  AttachmentUploadContentMismatchError,
  AttachmentUploadIncompleteError,
} from './attachment.errors.js';

/** Clients branch on these codes, so each rule keeps its own stable code and status. */
describe('attachment error codes', () => {
  const cases: readonly [string, DomainError, string, number][] = [
    ['upload missing', new AttachmentUploadIncompleteError(), 'UPLOAD_INCOMPLETE', 422],
    ['upload mismatch', new AttachmentUploadContentMismatchError(), 'UPLOAD_CONTENT_MISMATCH', 422],
    ['concurrent change', new AttachmentConcurrentChangeError(), 'ATTACHMENT_STATE_CHANGED', 422],
    ['invalid record', new AttachmentRecordInvalidError(), 'REFERENCE_INVALID', 422],
    ['not found', new AttachmentNotFoundError(), 'NOT_FOUND', 404],
    [
      'content type',
      new AttachmentContentTypeNotAllowedError('text/html'),
      'ATTACHMENT_TYPE_NOT_ACCEPTED',
      415,
    ],
    ['too large', new AttachmentTooLargeError(10), 'PAYLOAD_TOO_LARGE', 413],
  ];

  it.each(cases)('%s is %s (HTTP %i)', (_label, error, code, status) => {
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
  });
});
