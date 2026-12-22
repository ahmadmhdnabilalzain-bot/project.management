/**
 * Refuses an upload whose pages refer to an object the file does not hold: a drawing, an image or
 * a mark that is gone. qpdf's rewrite drops such a reference without a word, and some versions do
 * so before anything can list it, so the upload itself is read here, in the sandboxed process.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream } from '@cantoo/pdf-lib';
import { OverlayError } from './errors.js';

/** Where the object stands: a page tree node, an annotation, or anything else. */
type Kind = 'page' | 'annotation' | 'other';

/** Ways from a page or an annotation to what is not drawn. A dead one loses nothing. */
const NOT_DRAWN = ['Parent', 'P', 'Dest', 'A', 'AA', 'B', 'Popup', 'IRT', 'PieceInfo', 'Metadata']
  .concat('Thumb')
  .map((key) => PDFName.of(key));
const ANNOTS = PDFName.of('Annots');

function entriesOf(value: unknown, kind: Kind): [unknown, Kind][] {
  if (value instanceof PDFArray) return value.asArray().map((entry) => [entry, kind]);
  const dict = value instanceof PDFStream ? value.dict : value;
  if (!(dict instanceof PDFDict)) return [];
  // Only there: a resource may well be named `A` or `P`.
  const skipped = kind === 'other' ? [] : NOT_DRAWN;
  return dict
    .entries()
    .filter(([key]) => !skipped.includes(key))
    .map(([key, entry]) => {
      if (key === ANNOTS) return [entry, 'annotation'];
      if (kind === 'page' && key === PDFName.of('Kids')) return [entry, 'page'];
      return [entry, 'other'];
    });
}

/** The lines of `qpdf --show-xref` begin with `number/generation:`. */
function liveObjects(xref: string): Set<string> {
  return new Set(Array.from(xref.matchAll(/^(\d+)\/(\d+):/gm), ([, n, g]) => `${n} ${g}`));
}

function absentUnder(document: PDFDocument, live: ReadonlySet<string>): boolean {
  // One object may be reached in two ways that follow different keys.
  const seen = { page: new Set<PDFRef>(), annotation: new Set<PDFRef>(), other: new Set<PDFRef>() };
  const open: [unknown, Kind][] = [[document.catalog.get(PDFName.of('Pages')), 'page']];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const [entry, kind] = next;
    let value = entry;
    if (entry instanceof PDFRef) {
      if (seen[kind].has(entry)) continue;
      seen[kind].add(entry);
      value = document.context.lookup(entry);
      // Its bytes may still be there after a later save deleted it.
      const deleted = !live.has(`${String(entry.objectNumber)} ${String(entry.generationNumber)}`);
      if (value === undefined || deleted) return true;
    }
    for (const child of entriesOf(value, kind)) open.push(child);
  }
  return false;
}

export async function assertNothingAbsent(upload: Uint8Array, xref: string): Promise<void> {
  let protectedFile: boolean;
  let absent: boolean;
  try {
    const document = await PDFDocument.load(upload, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    protectedFile = document.isEncrypted;
    absent = !protectedFile && absentUnder(document, liveObjects(xref));
  } catch (cause) {
    throw new OverlayError('SOURCE_UNREADABLE', { cause });
  }
  if (protectedFile) throw new OverlayError('SOURCE_ENCRYPTED');
  if (absent) {
    const cause = new Error('a page refers to an object that the file does not hold');
    throw new OverlayError('SOURCE_DAMAGED', { cause });
  }
}
