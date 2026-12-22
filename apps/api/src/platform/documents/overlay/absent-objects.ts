/**
 * Refuses an upload whose pages refer to an object the file does not hold: a drawing, an image or
 * a mark that is gone. qpdf's rewrite drops such a reference without a word, and some versions do
 * so before anything can list it, so the upload itself is read here, in the sandboxed process.
 */
import { PDFArray, PDFDict, PDFName, PDFRef, PDFStream } from '@cantoo/pdf-lib';
import { OverlayError } from './errors.js';
import { type UploadObjects, uploadObjects } from './upload-objects.js';

/** Where a value stands, which says what of it is drawn. */
type Kind = 'page' | 'annotation' | 'appearance' | 'resources' | 'other';
type Found = readonly [unknown, Kind];

const names = (...keys: string[]) => new Set(keys.map((key) => PDFName.of(key)));
/** Ways from a page or an annotation to what is not drawn. A dead one loses nothing. */
const NAVIGATION = names(
  ...['Parent', 'P', 'Dest', 'A', 'AA', 'B', 'Popup', 'IRT', 'PieceInfo', 'Metadata', 'Thumb'],
);
/** What a drawing says about itself. */
const ABOUT_A_STREAM = names('Metadata', 'PieceInfo');
/** How a mark looks while it is pressed or pointed at: never on the sheet. */
const OTHER_LOOKS = names('D', 'R');
/** Says which operators a page uses; readers ignore it. */
const PROC_SET = PDFName.of('ProcSet');
const ANNOTS = PDFName.of('Annots');
const APPEARANCE = PDFName.of('AP');
const RESOURCES = PDFName.of('Resources');
const KIDS = PDFName.of('Kids');

const holds = (value: unknown): boolean =>
  value instanceof PDFRef ||
  value instanceof PDFArray ||
  value instanceof PDFDict ||
  value instanceof PDFStream;

function childKind(key: PDFName, parent: Kind): Kind {
  if (key === ANNOTS) return 'annotation';
  if (key === RESOURCES) return 'resources';
  if (parent === 'page' && key === KIDS) return 'page';
  if (parent === 'annotation' && key === APPEARANCE) return 'appearance';
  return 'other';
}

/** Whether an entry of a dictionary leads to something that is drawn. */
function drawn(key: PDFName, kind: Kind, stream: boolean): boolean {
  if (stream && ABOUT_A_STREAM.has(key)) return false;
  // Only there: a form or a font may well be named `ProcSet`.
  if (kind === 'resources') return key !== PROC_SET;
  if (kind === 'appearance') return !OTHER_LOOKS.has(key);
  // Only there: a resource may well be named `A` or `P`.
  return kind === 'other' || !NAVIGATION.has(key);
}

/** Puts on `open` what a value leads to: references and containers, and nothing else. */
function follow(value: unknown, kind: Kind, open: Found[]): void {
  if (value instanceof PDFArray) {
    // Not copied: a file may hold an array of millions of numbers.
    for (let i = 0; i < value.size(); i += 1) {
      const entry = value.get(i);
      if (holds(entry)) open.push([entry, kind]);
    }
    return;
  }
  const stream = value instanceof PDFStream;
  const dict = value instanceof PDFStream ? value.dict : value;
  if (!(dict instanceof PDFDict)) return;
  for (const [key, entry] of dict.entries()) {
    if (holds(entry) && drawn(key, kind, stream)) open.push([entry, childKind(key, kind)]);
  }
}

async function absentUnder(objects: UploadObjects): Promise<boolean> {
  const { root } = objects;
  const catalog = root instanceof PDFRef ? await objects.get(root) : root;
  if (!(catalog instanceof PDFDict)) throw new Error('the file has no catalog');
  // One object may be reached in two ways that follow different keys.
  const seen: Record<Kind, Set<PDFRef>> = {
    page: new Set(),
    annotation: new Set(),
    appearance: new Set(),
    resources: new Set(),
    other: new Set(),
  };
  const open: Found[] = [[catalog.get(PDFName.of('Pages')), 'page']];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const [entry, kind] = next;
    let value = entry;
    if (entry instanceof PDFRef) {
      if (seen[kind].has(entry)) continue;
      seen[kind].add(entry);
      value = await objects.get(entry);
      if (value === undefined) return true;
    }
    follow(value, kind, open);
  }
  return false;
}

/** `listing` is what qpdf says of the upload's cross-reference and trailer. */
export async function assertNothingAbsent(upload: Buffer, listing: string): Promise<void> {
  let encrypted: boolean;
  let absent: boolean;
  try {
    const objects = uploadObjects(upload, listing);
    encrypted = objects.encrypted;
    absent = !encrypted && (await absentUnder(objects));
  } catch (cause) {
    throw new OverlayError('SOURCE_UNREADABLE', { cause });
  }
  if (encrypted) throw new OverlayError('SOURCE_ENCRYPTED');
  if (absent) {
    const cause = new Error('a page refers to an object that the file does not hold');
    throw new OverlayError('SOURCE_DAMAGED', { cause });
  }
}
