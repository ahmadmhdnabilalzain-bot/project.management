import {
  completeAttachmentRoute,
  createAttachmentRoute,
  PROBLEM_CODES,
  type AttachmentResponse,
} from '@pm/contracts';
import { unexpectedAnswer } from './answers';
import type { ApiClient } from './client';
import { ApiError } from './errors';
import { contentTypeOf, sendFile, sha256Of, UploadFailedError } from './upload-transfer';

/**
 * One file onto one record: a slot, the bytes, the confirmation. How far it got is kept, so that
 * trying again goes on from there and adds no second file.
 */

/** The server reads the whole file back before it answers. */
const COMPLETE_TIMEOUT_MS = 120_000;

export type UploadStep =
  { readonly step: 'sending'; readonly sent: number } | { readonly step: 'checking' };

export interface UploadAttempt {
  /** Which file, on which record. */
  readonly of: string;
  /** The server answers the same key with the same slot. */
  readonly key: string;
  /** The attachment whose bytes have arrived. */
  sentAs?: string;
  /** The server's answer to the confirmation. */
  confirmed?: AttachmentResponse;
}

export function attemptFor(
  last: UploadAttempt | undefined,
  recordId: string,
  file: File,
): UploadAttempt {
  const of = JSON.stringify([recordId, file.name, file.size, file.lastModified, file.type]);
  return last?.of === of ? last : { of, key: crypto.randomUUID() };
}

/**
 * Whether the slot can no longer be used: storage refused the address (it expires), or the server
 * rejected or no longer knows the file. A lost answer leaves it usable.
 */
export function isSpent(error: unknown): boolean {
  if (error instanceof UploadFailedError) return error.status >= 400 && error.status < 500;
  return (
    error instanceof ApiError &&
    (error.code === PROBLEM_CODES.uploadContentMismatch ||
      error.code === PROBLEM_CODES.uploadIncomplete ||
      error.code === PROBLEM_CODES.attachmentEncrypted ||
      error.code === PROBLEM_CODES.attachmentMediaTooLong ||
      error.code === PROBLEM_CODES.attachmentMediaUnreadable ||
      error.code === PROBLEM_CODES.attachmentPhotoUnreadable ||
      // The unfinished file was removed from the list meanwhile.
      error.code === PROBLEM_CODES.notFound)
  );
}

export async function uploadRecordFile(
  client: ApiClient,
  record: { projectId: string; recordType: string; recordId: string },
  file: File,
  attempt: UploadAttempt,
  onStep: (step: UploadStep) => void,
): Promise<AttachmentResponse> {
  const { projectId, recordType, recordId } = record;
  if (attempt.sentAs === undefined) {
    onStep({ step: 'sending', sent: 0 });
    const slot = await client.call(createAttachmentRoute, {
      params: { projectId },
      body: {
        recordType,
        recordId,
        filename: file.name,
        contentType: contentTypeOf(file),
        sizeBytes: file.size,
      },
      idempotencyKey: attempt.key,
    });
    if (!('upload' in slot.data)) {
      throw unexpectedAnswer(createAttachmentRoute.operationId, slot.status);
    }
    await sendFile({
      url: slot.data.upload.url,
      headers: slot.data.upload.headers,
      body: file,
      onProgress: (sent) => {
        onStep({ step: 'sending', sent });
      },
    });
    attempt.sentAs = slot.data.attachment.id;
  }
  if (attempt.confirmed === undefined) {
    onStep({ step: 'checking' });
    const answer = await client.call(completeAttachmentRoute, {
      params: { projectId, attachmentId: attempt.sentAs },
      body: { sha256: await sha256Of(file) },
      timeoutMs: COMPLETE_TIMEOUT_MS,
    });
    if (!('status' in answer.data && 'id' in answer.data)) {
      throw unexpectedAnswer(completeAttachmentRoute.operationId, answer.status);
    }
    attempt.confirmed = answer.data;
  }
  return attempt.confirmed;
}
