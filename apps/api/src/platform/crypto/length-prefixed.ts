/**
 * Unambiguous concatenation for authenticated data: each part is written as a 4-byte big-endian
 * length followed by its UTF-8 bytes, so ("ab", "c") and ("a", "bc") never produce the same bytes.
 */
export function encodeLengthPrefixed(parts: readonly string[]): Uint8Array {
  const encoder = new TextEncoder();
  const encoded = parts.map((part) => encoder.encode(part));
  const total = encoded.reduce((sum, part) => sum + 4 + part.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const part of encoded) {
    view.setUint32(offset, part.length, false);
    out.set(part, offset + 4);
    offset += 4 + part.length;
  }
  return out;
}
