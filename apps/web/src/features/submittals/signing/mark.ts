import type { DecisionSignature } from '@pm/contracts';

/** What the person puts beside their decision. A drawing is kept as a PNG data URL. */
export interface MarkDraft {
  readonly kind: 'typed' | 'drawn';
  readonly name: string;
  readonly drawing: string | null;
}

export const EMPTY_MARK: MarkDraft = { kind: 'typed', name: '', drawing: null };

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const bytesOf = (dataUrl: string): Uint8Array<ArrayBuffer> => {
  const encoded = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  return Uint8Array.from(encoded, (character) => character.charCodeAt(0));
};

export const hasMark = (mark: MarkDraft): boolean =>
  mark.kind === 'typed' ? mark.name.trim() !== '' : mark.drawing !== null;

/**
 * The mark as it travels: its kind and the hash of what was made. The mark is not the proof of a
 * signature (design 4.5), and no route stores the picture itself.
 */
export async function markToSend(mark: MarkDraft): Promise<DecisionSignature['mark']> {
  const bytes =
    mark.kind === 'typed'
      ? new TextEncoder().encode(mark.name.trim().normalize('NFC'))
      : bytesOf(mark.drawing ?? '');
  return { kind: mark.kind, sha256: await sha256Hex(bytes) };
}
