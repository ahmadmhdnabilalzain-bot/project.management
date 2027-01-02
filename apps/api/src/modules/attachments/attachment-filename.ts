/** Longest stored filename, in characters. Matches the `attachments_filename_length` CHECK. */
export const MAX_FILENAME_LENGTH = 255;
const MAX_EXTENSION_LENGTH = 16;

/**
 * Makes a client-supplied filename safe to store and display: Unicode NFC, no directory parts,
 * no control or invisible characters (this includes bidi overrides that disguise extensions),
 * single spaces, no leading dots, and at most {@link MAX_FILENAME_LENGTH} characters with the
 * extension kept. Returns `undefined` when nothing usable remains.
 *
 * The name is display metadata only: storage keys never contain it.
 */
export function normaliseFilename(raw: string): string | undefined {
  const lastSegment = raw.normalize('NFC').split(/[/\\]/).pop() ?? '';
  const cleaned = lastSegment
    .replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim();
  if (cleaned === '') {
    return undefined;
  }
  const characters = Array.from(cleaned);
  if (characters.length <= MAX_FILENAME_LENGTH) {
    return cleaned;
  }
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 ? Array.from(cleaned.slice(dot)) : [];
  const keep = extension.length <= MAX_EXTENSION_LENGTH ? extension : [];
  const stem = Array.from(dot > 0 && keep.length > 0 ? cleaned.slice(0, dot) : cleaned);
  return [...stem.slice(0, MAX_FILENAME_LENGTH - keep.length), ...keep].join('');
}

/** RFC 5987 `filename*` value: percent-encode everything outside the attr-char set. */
function encodeExtendedValue(value: string): string {
  return encodeURIComponent(value).replaceAll(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * `Content-Disposition: attachment` value with an ASCII fallback and an RFC 5987 UTF-8 name.
 * `attachment` stops browsers rendering user content inline (threat model T-19).
 */
export function attachmentContentDisposition(filename: string): string {
  return contentDisposition('attachment', filename);
}

/** As above, for a file a module shows in place. Only for types {@link isViewable} accepts. */
export function inlineContentDisposition(filename: string): string {
  return contentDisposition('inline', filename);
}

/** Types a browser shows without running anything in them. */
const VIEWABLE = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

export const isViewable = (contentType: string): boolean => VIEWABLE.has(contentType);

function contentDisposition(kind: 'attachment' | 'inline', filename: string): string {
  const fallback = filename.replaceAll(/[^\x20-\x7E]|["\\%;]/g, '_');
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encodeExtendedValue(filename)}`;
}

/** Media type without parameters, lower-cased: `Image/PNG; charset=x` -> `image/png`. `undefined` if malformed. */
export function normaliseContentType(raw: string): string | undefined {
  const base = raw.split(';')[0]?.trim().toLowerCase() ?? '';
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(base) ? base : undefined;
}

/**
 * Names that browsers and phones give an Ogg file, whatever it holds. Each is taken for a voice
 * note, and the check of its bytes refuses anything that is not one Opus stream.
 */
const OGG_ALIASES: ReadonlySet<string> = new Set(['application/ogg', 'video/ogg']);

/** The type an upload is signed for and stored as. */
export function declaredContentTypeOf(raw: string): string | undefined {
  const type = normaliseContentType(raw);
  return type !== undefined && OGG_ALIASES.has(type) ? 'audio/ogg' : type;
}
