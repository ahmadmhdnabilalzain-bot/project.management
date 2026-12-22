/**
 * Missing-glyph detection (ADR-0017 D2). Reads the `cmap` table of the bundled TrueType fonts
 * and reports which text fields hold a character none of them can draw, so the gap is logged
 * by the platform and not found by a customer.
 */

type Range = readonly [first: number, last: number];

function findTable(view: DataView, tag: string): number | undefined {
  const count = view.getUint16(4);
  for (let i = 0; i < count; i += 1) {
    const record = 12 + i * 16;
    const name = String.fromCharCode(...[0, 1, 2, 3].map((j) => view.getUint8(record + j)));
    if (name === tag) return view.getUint32(record + 8);
  }
  return undefined;
}

/** Format 12: groups of consecutive code points. */
function readGroups(view: DataView, table: number): Range[] {
  const count = view.getUint32(table + 12);
  return Array.from({ length: count }, (_, i): Range => {
    const group = table + 16 + i * 12;
    return [view.getUint32(group), view.getUint32(group + 4)];
  });
}

/** Format 4: segments of the Basic Multilingual Plane. */
function readSegments(view: DataView, table: number): Range[] {
  const bytes = view.getUint16(table + 6);
  const ends = table + 14;
  const starts = ends + bytes + 2;
  return Array.from({ length: bytes / 2 }, (_, i): Range => {
    return [view.getUint16(starts + i * 2), view.getUint16(ends + i * 2)];
  }).filter(([first]) => first !== 0xffff);
}

/** Code-point ranges a font maps. Throws on a file without a supported Unicode `cmap`. */
export function readCoverage(font: Uint8Array): Range[] {
  const view = new DataView(font.buffer, font.byteOffset, font.byteLength);
  const cmap = findTable(view, 'cmap');
  if (cmap === undefined) throw new Error('Font has no cmap table');
  const tables = Array.from({ length: view.getUint16(cmap + 2) }, (_, i) => {
    return cmap + view.getUint32(cmap + 4 + i * 8 + 4);
  });
  const full = tables.find((table) => view.getUint16(table) === 12);
  if (full !== undefined) return readGroups(view, full);
  const basic = tables.find((table) => view.getUint16(table) === 4);
  if (basic !== undefined) return readSegments(view, basic);
  throw new Error('Font has no Unicode cmap of format 4 or 12');
}

// Line breaks, joiners, direction marks and variation selectors have no glyph of their own.
const INVISIBLE = /[\n\u200b-\u200f\p{Variation_Selector}]/u;

/**
 * Letters the fonts can draw in parts but not archive: the drawn glyph has no Unicode value,
 * and the PDF/A conversion fails without saying why. They are compared composed (NFC), so the
 * same letter typed as a base and a mark is found too.
 */
const UNARCHIVABLE: ReadonlySet<number> = new Set([0x1e7, 0x1f5, 0x1e21]);

export interface GlyphGap {
  /** Path of the field that holds the character. */
  readonly field: string;
  readonly codePoint: number;
}

export function covers(font: readonly Range[], codePoint: number): boolean {
  return font.some(([first, last]) => codePoint >= first && codePoint <= last);
}

/**
 * Each character no font covers, once per field. The field's value is never returned: the
 * code point is enough to find it, and says nothing else about a person's text.
 */
export function findGlyphGaps(
  textFields: Readonly<Record<string, string>>,
  coverage: readonly (readonly Range[])[],
): GlyphGap[] {
  return Object.entries(textFields).flatMap(([field, value]) =>
    [...new Set(value.normalize('NFC'))]
      .filter((char) => !INVISIBLE.test(char))
      .map((char) => char.codePointAt(0) ?? 0)
      .filter(
        (codePoint) =>
          UNARCHIVABLE.has(codePoint) || !coverage.some((font) => covers(font, codePoint)),
      )
      .map((codePoint) => ({ field, codePoint })),
  );
}
