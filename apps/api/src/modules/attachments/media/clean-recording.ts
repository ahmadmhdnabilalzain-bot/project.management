import type { MediaKind } from '@pm/contracts';
import { type CleanedMedia, cleanIsoMedia } from './iso-media.js';
import { cleanOggOpus } from './ogg-opus.js';

/**
 * The cleaner of the declared type. Each one takes its own format only, so a recording declared as
 * the other is refused.
 */
export function cleanRecording(
  bytes: Uint8Array,
  contentType: string,
  kind: MediaKind,
): Promise<CleanedMedia> {
  return contentType === 'audio/ogg' ? cleanOggOpus(bytes) : cleanIsoMedia(bytes, kind);
}
