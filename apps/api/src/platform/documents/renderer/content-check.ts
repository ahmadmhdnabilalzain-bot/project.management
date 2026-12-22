/**
 * A document that silently loses text must never be stored. The renderer reports success when
 * a font fails to load or a run of text is dropped, so the PDF is compared with the page.
 */
import { covers, findGlyphGaps, pageText, type RenderBundle } from '@pm/doc-templates';
import { DOCUMENT_GENERATION_ERROR_CODES as CODES } from '@pm/contracts';
import { readBody } from './body-text.js';
import { countCharacters } from './character-counts.js';
import { type ContentDefect, DocumentContentError } from './errors.js';
import type { LoadedFonts } from './font-store.js';
import type { PdfContent } from './pdf-content.js';

const codePointName = (codePoint: number): string =>
  `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;

export function assertGlyphs(bundle: RenderBundle, fonts: LoadedFonts): void {
  const defects = findGlyphGaps(bundle.textFields, fonts.coverage).map(
    ({ field, codePoint }): ContentDefect => ({
      kind: 'glyph_missing',
      field,
      codePoint: codePointName(codePoint),
    }),
  );
  if (defects.length > 0) throw new DocumentContentError(CODES.docgenGlyphMissing, defects);
}

function lostText(bundle: RenderBundle, content: PdfContent): ContentDefect[] {
  const { characters: found, missing } = readBody(bundle, content);
  const fields = Object.entries(bundle.textFields).map(
    ([field, value]) => [field, countCharacters(value)] as const,
  );
  const lost = [...countCharacters(pageText(bundle.indexHtml))]
    .filter(([char, count]) => (found.get(char) ?? 0) < count)
    .flatMap(([char]): ContentDefect[] => {
      const codePoint = codePointName(char.codePointAt(0) ?? 0);
      const holders = fields.filter(([, counts]) => counts.has(char));
      if (holders.length === 0) return [{ kind: 'text_lost', codePoint }];
      return holders.map(([field]) => ({ kind: 'text_lost', field, codePoint }));
    });
  return [...missing, ...lost];
}

// `IBMPlexSans-Bold` and the file `IBMPlexSans_700Bold.ttf` are the family `IBMPlexSans`.
const familyOf = (name: string): string =>
  name.replace(/^[A-Z]{6}\+/, '').split(/[-_.]/)[0] ?? name;

/**
 * The families the page needs: for each character, the first bundled font in the page's font
 * order that has it. Anything else, a bundled fallback included, means a face did not load.
 */
function replacedFonts(
  bundle: RenderBundle,
  content: PdfContent,
  fonts: LoadedFonts,
): ContentDefect[] {
  const expected = new Set<string>();
  // Both forms: a letter no face has whole is drawn as base and mark, each from its own face.
  const text = pageText(bundle.indexHtml);
  for (const char of new Set(text.normalize('NFC') + text.normalize('NFD'))) {
    const at = fonts.coverage.findIndex((font) => covers(font, char.codePointAt(0) ?? 0));
    const file = fonts.files[at];
    if (file) expected.add(familyOf(file.name));
  }
  return content.fonts
    .filter((font) => !expected.has(familyOf(font)))
    .map((font) => ({ kind: 'font_replaced', font }));
}

export function assertContentComplete(
  bundle: RenderBundle,
  content: PdfContent,
  fonts: LoadedFonts,
): void {
  const defects = [...replacedFonts(bundle, content, fonts), ...lostText(bundle, content)];
  if (content.drawsMissingGlyph) defects.push({ kind: 'glyph_missing' });
  if (defects.length > 0) throw new DocumentContentError(CODES.docgenContentLost, defects);
}
