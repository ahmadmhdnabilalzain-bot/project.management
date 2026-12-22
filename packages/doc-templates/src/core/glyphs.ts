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

// Line breaks, joiners and direction marks have no glyph of their own.
const INVISIBLE = /[\n\u200b-\u200f]/u;

/** Field paths holding at least one character that no font covers. Values are never returned. */
export function findGlyphGaps(
  textFields: Readonly<Record<string, string>>,
  coverage: readonly (readonly Range[])[],
): string[] {
  const covered = (codePoint: number): boolean =>
    coverage.some((font) => font.some(([first, last]) => codePoint >= first && codePoint <= last));
  return Object.entries(textFields)
    .filter(([, value]) =>
      Array.from(value).some((char) => !INVISIBLE.test(char) && !covered(char.codePointAt(0) ?? 0)),
    )
    .map(([path]) => path);
}
