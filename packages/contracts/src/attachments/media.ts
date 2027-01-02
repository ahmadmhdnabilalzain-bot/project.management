/**
 * Short videos and voice notes taken as evidence (P-MEDIA). The server accepts the ISO base media
 * formats phones record (MP4, MOV, M4A) and voice notes in Ogg Opus: their structure can be
 * checked and the place of recording removed without encoding the file again. The web reads the
 * same limits, to pick a player and to say what is accepted.
 */
export type MediaKind = 'video' | 'audio';

const MEDIA_TYPES: Readonly<Record<string, MediaKind>> = {
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'audio/mp4': 'audio',
  'audio/x-m4a': 'audio',
  'audio/ogg': 'audio',
};

export const MEDIA_CONTENT_TYPES: readonly string[] = Object.keys(MEDIA_TYPES);

/** An upper bound on top of the installation's own limit for any file. */
export const MEDIA_LIMITS: Readonly<
  Record<MediaKind, { readonly maxBytes: number; readonly maxSeconds: number }>
> = {
  video: { maxBytes: 100 * 1024 * 1024, maxSeconds: 180 },
  audio: { maxBytes: 25 * 1024 * 1024, maxSeconds: 600 },
};

export function mediaKindOf(contentType: string): MediaKind | undefined {
  return Object.hasOwn(MEDIA_TYPES, contentType) ? MEDIA_TYPES[contentType] : undefined;
}
