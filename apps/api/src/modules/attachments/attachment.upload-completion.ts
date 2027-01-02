import type { Admission } from './attachment.repository.js';
import { scopeOfRow } from './attachment.repository.js';
import { MEDIA_LIMITS, type MediaKind, mediaKindOf } from '@pm/contracts';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  ObjectChangedError,
  ObjectMissingError,
  type ObjectStorage,
  ObjectTooLargeError,
} from '../../platform/storage/index.js';
import { normaliseContentType } from './attachment-filename.js';
import { digestTimeoutMs, type LeasedAttachment } from './attachment.completion-admission.js';
import { assertTransition } from './attachment-status.js';
import {
  AttachmentConcurrentChangeError,
  AttachmentMediaTooLongError,
  AttachmentMediaUnreadableError,
  AttachmentNotFoundError,
  AttachmentUploadContentMismatchError,
  AttachmentUploadIncompleteError,
} from './attachment.errors.js';
import { failureFields, objectRef } from './attachment.log-fields.js';
import type { AttachmentRecord } from './attachment.model.js';
import { cleanRecording } from './media/clean-recording.js';
import type { CleanedMedia } from './media/iso-media.js';
import { looksLikeRecording, SNIFF_BYTES } from './media/iso-sniff.js';
import type { AttachmentRuntime } from './attachment.ports.js';
import type { AttachmentRepository } from './attachment.repository.js';
import { type AttachmentLogger, statusChange, storedKeyFor } from './attachment.storage.js';
import { callStorage } from './storage-call.js';

/** How often one request re-inspects a pending object that keeps being replaced under it. */
const MAX_INSPECTIONS = 3;

/**
 * One request to confirm a `pending_upload` attachment whose caller is already authorised.
 *
 * The client can write anything to the pending key, at any time, so nothing about it is trusted:
 * each attempt copies it to its own new key and checks that copy, which no client can write.
 * The pending object is deleted only after the row has recorded the outcome, so a failure at any
 * earlier step can be retried. Never log the hash.
 */
export class UploadCompletion {
  constructor(
    private readonly repository: AttachmentRepository,
    private readonly storage: ObjectStorage,
    private readonly runtime: AttachmentRuntime,
    private readonly logger: AttachmentLogger,
  ) {}

  async confirm(
    { attachment, leaseUntil }: LeasedAttachment,
    sha256: string,
    admit?: Admission,
  ): Promise<AttachmentRecord> {
    for (let attempt = 1; attempt <= MAX_INSPECTIONS; attempt += 1) {
      const inspected = await callStorage(() => this.storage.head(attachment.storageKey));
      if (inspected === undefined) {
        return this.settledElsewhere(attachment, new AttachmentUploadIncompleteError());
      }
      if (
        inspected.sizeBytes !== attachment.sizeBytes ||
        normaliseContentType(inspected.contentType ?? '') !== attachment.declaredContentType ||
        (inspected.contentEncoding ?? '') !== ''
      ) {
        return this.reject(attachment, 'declaration_mismatch');
      }

      const storedKey = storedKeyFor(attachment, this.runtime.newId());
      try {
        await callStorage(() =>
          this.storage.copy({
            sourceKey: attachment.storageKey,
            destinationKey: storedKey,
            expectedSourceEtag: inspected.etag,
            contentType: attachment.declaredContentType,
          }),
        );
      } catch (error) {
        if (error instanceof ObjectMissingError) {
          return this.settledElsewhere(attachment, new AttachmentUploadIncompleteError());
        }
        // Replaced since the inspection: look again, and let the content check decide.
        if (error instanceof ObjectChangedError) {
          continue;
        }
        // A timed-out copy may still have happened.
        await this.discard(attachment.id, storedKey);
        throw error;
      }
      return this.verifyAndQuarantine({ attachment, leaseUntil }, storedKey, sha256, admit);
    }
    return this.settledElsewhere(attachment, new AttachmentConcurrentChangeError());
  }

  /** Checks this attempt's private copy against the uploader's hash and records its key. */
  private async verifyAndQuarantine(
    { attachment, leaseUntil }: LeasedAttachment,
    storedKey: string,
    sha256: string,
    admit: Admission | undefined,
  ): Promise<AttachmentRecord> {
    let matches: boolean;
    try {
      matches = await this.holdsExactly(storedKey, attachment.sizeBytes, sha256);
    } catch (error) {
      await this.discard(attachment.id, storedKey);
      throw error;
    }
    if (!matches) {
      await this.discard(attachment.id, storedKey);
      return this.reject(attachment, 'content_mismatch');
    }
    const kind = mediaKindOf(attachment.declaredContentType);
    if (kind === undefined) await this.refuseUndeclaredRecording(attachment, storedKey);
    const storedSha256 =
      kind === undefined ? sha256 : await this.cleanMedia(attachment, { storedKey, sha256, kind });

    // Past the lease another attempt, or the sweep, may act on these objects: record nothing.
    if (this.runtime.now() >= leaseUntil) {
      await this.discard(attachment.id, storedKey);
      return this.settledElsewhere(attachment, new AttachmentConcurrentChangeError());
    }
    assertTransition(attachment.status, 'quarantined');
    let updated: AttachmentRecord | undefined;
    try {
      updated = await this.repository.transition({
        ...statusChange(attachment, 'quarantined', this.runtime.now(), storedKey),
        sha256: storedSha256,
        ...(admit === undefined ? {} : { admit }),
      });
    } catch (error) {
      await this.discardIfNeverRecorded(attachment, storedKey);
      throw error;
    }
    if (updated === undefined) {
      await this.discard(attachment.id, storedKey);
      return this.settledElsewhere(attachment, new AttachmentConcurrentChangeError());
    }
    await this.discard(attachment.id, attachment.storageKey);
    this.logger.info(
      { attachmentId: attachment.id, status: updated.status },
      'Attachment upload confirmed',
    );
    return updated;
  }

  /** A recording sent under another type would pass by the cleaning, so the content decides. */
  private async refuseUndeclaredRecording(
    attachment: AttachmentRecord,
    storedKey: string,
  ): Promise<void> {
    let recording: boolean;
    try {
      const start = await callStorage(() => this.firstBytes(storedKey, SNIFF_BYTES));
      recording = looksLikeRecording(start, attachment.sizeBytes);
    } catch (error) {
      await this.discard(attachment.id, storedKey);
      throw error;
    }
    if (!recording) return;
    await this.discard(attachment.id, storedKey);
    await this.reject(attachment, 'recording_declared_as_another_type');
    // Another request had already taken the row further; this one has no file to offer.
    throw new AttachmentConcurrentChangeError();
  }

  private async firstBytes(key: string, count: number): Promise<Uint8Array> {
    const held: Uint8Array[] = [];
    let length = 0;
    // Leaving the loop ends the download.
    for await (const piece of this.storage.readStream(key)) {
      held.push(piece);
      length += piece.length;
      if (length >= count) break;
    }
    return Buffer.concat(held).subarray(0, count);
  }

  /**
   * A video or voice note is checked, and loses the place where it was recorded, before anything
   * else sees it. Returns the hash of what is now stored.
   */
  private async cleanMedia(
    attachment: AttachmentRecord,
    { storedKey, sha256, kind }: { storedKey: string; sha256: string; kind: MediaKind },
  ): Promise<string> {
    let cleaned: CleanedMedia;
    let storedSha256 = sha256;
    try {
      const bytes = await callStorage(() =>
        this.storage.readBytes(storedKey, attachment.sizeBytes),
      );
      cleaned = await cleanRecording(bytes, attachment.declaredContentType, kind);
      if (cleaned.ok && cleaned.changed) {
        const body = cleaned.bytes;
        await callStorage(() =>
          this.storage.put({
            key: storedKey,
            contentType: attachment.declaredContentType,
            body,
          }),
        );
        storedSha256 = createHash('sha256').update(body).digest('hex');
      }
    } catch (error) {
      await this.discard(attachment.id, storedKey);
      throw error;
    }
    if (cleaned.ok) return storedSha256;
    await this.discard(attachment.id, storedKey);
    return this.reject(
      attachment,
      `media_${cleaned.reason}`,
      cleaned.reason === 'too_long'
        ? new AttachmentMediaTooLongError(MEDIA_LIMITS[kind].maxSeconds)
        : new AttachmentMediaUnreadableError(),
    ).then(() => {
      // Another request had already taken the row further; this one has no file to offer.
      throw new AttachmentConcurrentChangeError();
    });
  }

  private async holdsExactly(key: string, sizeBytes: number, sha256: string): Promise<boolean> {
    try {
      const digest = await callStorage(() =>
        this.storage.digest({ key, maxBytes: sizeBytes, timeoutMs: digestTimeoutMs(sizeBytes) }),
      );
      const expected = Buffer.from(sha256, 'hex');
      const actual = Buffer.from(digest.sha256, 'hex');
      return (
        digest.sizeBytes === sizeBytes &&
        expected.length === actual.length &&
        timingSafeEqual(expected, actual)
      );
    } catch (error) {
      if (error instanceof ObjectTooLargeError) {
        return false;
      }
      throw error;
    }
  }

  /**
   * A failed status change may still have been committed (a lost acknowledgement), so the copy is
   * only safe to delete once it can no longer be recorded. Advancing the row version under the
   * same guard settles that: the update waits for an in-flight one and then only one has applied.
   * If the database cannot say, the copy is kept and logged: an orphan beats a lost file.
   */
  private async discardIfNeverRecorded(
    attachment: AttachmentRecord,
    storedKey: string,
  ): Promise<void> {
    try {
      const fenced = await this.repository.transition(
        statusChange(attachment, attachment.status, this.runtime.now()),
      );
      const current = fenced ?? (await this.reread(attachment));
      if (current.storageKey !== storedKey) {
        await this.discard(attachment.id, storedKey);
      }
    } catch (error) {
      this.logger.warn(
        { ...failureFields(error), attachmentId: attachment.id, objectRef: objectRef(storedKey) },
        'Outcome of a status change is unknown; keeping the stored copy',
      );
    }
  }

  /**
   * Another request got there first, or the object is simply not there. If the row has left the
   * status this attempt started from, that outcome is the answer; otherwise `otherwise` is.
   */
  private async settledElsewhere(
    attachment: AttachmentRecord,
    otherwise: Error,
  ): Promise<AttachmentRecord> {
    const current = await this.reread(attachment);
    if (current.status !== attachment.status) {
      return current;
    }
    throw otherwise;
  }

  private async reread(attachment: AttachmentRecord): Promise<AttachmentRecord> {
    const current = await this.repository.findById(scopeOfRow(attachment), attachment.id);
    if (current === undefined) {
      throw new AttachmentNotFoundError();
    }
    return current;
  }

  /** Records the rejection, then removes the client-writable object. */
  private async reject(
    attachment: AttachmentRecord,
    reason: string,
    error: Error = new AttachmentUploadContentMismatchError(),
  ): Promise<AttachmentRecord> {
    assertTransition(attachment.status, 'rejected');
    const rejected = await this.repository.transition(
      statusChange(attachment, 'rejected', this.runtime.now()),
    );
    if (rejected === undefined) {
      const current = await this.reread(attachment);
      if (current.status === attachment.status) {
        throw new AttachmentConcurrentChangeError();
      }
      if (current.status !== 'rejected') {
        return current;
      }
      throw error;
    }
    await this.discard(attachment.id, attachment.storageKey);
    this.logger.warn(
      { attachmentId: attachment.id, reason, declaredSizeBytes: attachment.sizeBytes },
      'Attachment upload rejected',
    );
    throw error;
  }

  /** Best-effort delete of an object nothing refers to. A failure is logged, never hidden. */
  private async discard(attachmentId: string, storageKey: string): Promise<void> {
    try {
      await this.storage.delete(storageKey);
    } catch (error) {
      this.logger.warn(
        { ...failureFields(error), attachmentId, objectRef: objectRef(storageKey) },
        'Could not delete an unreferenced object',
      );
    }
  }
}
