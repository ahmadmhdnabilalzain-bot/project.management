/**
 * What an uploaded file loses before anything else sees it: a recording and a photo lose the place
 * they were taken. The content decides what a file is, so a wrong declared type passes nothing by.
 */
import { createHash } from 'node:crypto';
import { MEDIA_LIMITS, type MediaKind, mediaKindOf } from '@pm/contracts';
import type { ObjectStorage } from '../../platform/storage/index.js';
import {
  AttachmentMediaTooLongError,
  AttachmentMediaUnreadableError,
  AttachmentPhotoUnreadableError,
  AttachmentUploadContentMismatchError,
} from './attachment.errors.js';
import type { AttachmentRecord } from './attachment.model.js';
import { cleanIsoMedia } from './media/iso-media.js';
import { looksLikeRecording, SNIFF_BYTES } from './media/iso-sniff.js';
import { photoFormatOf, type PhotoFormat, removePhotoLocation } from './photo/photo-location.js';
import { callStorage } from './storage-call.js';

/** The hash of what is now stored, or why the file is refused. */
export type CleaningOutcome =
  | { readonly refused?: undefined; readonly sha256: string }
  | { readonly refused: { readonly reason: string; readonly error: Error } };

const refuse = (reason: string, error: Error): CleaningOutcome => ({ refused: { reason, error } });

type Cleaned =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly changed: boolean }
  | { readonly ok: false; readonly refusal: CleaningOutcome };

async function recording(bytes: Uint8Array, kind: MediaKind): Promise<Cleaned> {
  const cleaned = await cleanIsoMedia(bytes, kind);
  if (cleaned.ok) return cleaned;
  const error =
    cleaned.reason === 'too_long'
      ? new AttachmentMediaTooLongError(MEDIA_LIMITS[kind].maxSeconds)
      : new AttachmentMediaUnreadableError();
  return { ok: false, refusal: refuse(`media_${cleaned.reason}`, error) };
}

async function photo(bytes: Uint8Array, format: PhotoFormat): Promise<Cleaned> {
  const cleaned = await removePhotoLocation(bytes, format);
  if (cleaned.ok) return cleaned;
  return {
    ok: false,
    refusal: refuse('photo_unreadable', new AttachmentPhotoUnreadableError()),
  };
}

async function firstBytes(storage: ObjectStorage, key: string): Promise<Buffer> {
  const held: Uint8Array[] = [];
  let length = 0;
  // Leaving the loop ends the download.
  for await (const piece of storage.readStream(key)) {
    held.push(piece);
    length += piece.length;
    if (length >= SNIFF_BYTES) break;
  }
  return Buffer.concat(held).subarray(0, SNIFF_BYTES);
}

/** Runs the work as one of the few files of this size the process holds at once. */
export type HoldWhole = <T>(sizeBytes: number, work: () => Promise<T>) => Promise<T>;

/**
 * Cleans the private copy at `storedKey` and stores it again if it changed. A storage failure is
 * thrown; the caller discards the copy then, and after a refusal.
 */
export async function cleanStoredContent(
  { storage, hold }: { readonly storage: ObjectStorage; readonly hold: HoldWhole },
  attachment: AttachmentRecord,
  { storedKey, sha256 }: { readonly storedKey: string; readonly sha256: string },
): Promise<CleaningOutcome> {
  const { declaredContentType: contentType, sizeBytes } = attachment;
  const kind = mediaKindOf(contentType);
  let clean: (bytes: Uint8Array) => Promise<Cleaned>;
  if (kind !== undefined) {
    clean = (bytes) => recording(bytes, kind);
  } else {
    const start = await callStorage(() => firstBytes(storage, storedKey));
    if (looksLikeRecording(start, sizeBytes)) {
      return refuse(
        'recording_declared_as_another_type',
        new AttachmentUploadContentMismatchError(),
      );
    }
    const format = photoFormatOf(start);
    if (format === undefined) return { sha256 };
    clean = (bytes) => photo(bytes, format);
  }
  // Taken here, where the content has said the file is read whole, whatever it was called.
  return hold(sizeBytes, async () => {
    const cleaned = await clean(await callStorage(() => storage.readBytes(storedKey, sizeBytes)));
    if (!cleaned.ok) return cleaned.refusal;
    if (!cleaned.changed) return { sha256 };
    const body = cleaned.bytes;
    await callStorage(() => storage.put({ key: storedKey, contentType, body }));
    return { sha256: createHash('sha256').update(body).digest('hex') };
  });
}
