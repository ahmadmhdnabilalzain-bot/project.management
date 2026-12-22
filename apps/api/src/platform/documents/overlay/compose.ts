/**
 * Lays overlay pages over pages of an uploaded PDF. The source is untrusted: run this only through
 * `runCompose` (sandbox.ts), which bounds its time and memory.
 */
import {
  PDFArray,
  PDFDocument,
  type PDFEmbeddedPage,
  PDFName,
  type PDFPage,
  PDFRef,
} from '@cantoo/pdf-lib';
import { OverlayError } from './errors.js';
import {
  type Box,
  displayedSize,
  placementMatrix,
  type Rotation,
  rotationOf,
  type Size,
  visibleBox,
} from './placement.js';

export interface ComposeJob {
  readonly source: Uint8Array;
  /** Page `i` of the overlay goes onto source page `pageNumbers[i]` (from 1). */
  readonly overlay: Uint8Array;
  readonly pageNumbers: readonly number[];
}

async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    // A broken object is refused: a marked-up drawing that silently lost a part is worse than none.
    const document = await PDFDocument.load(bytes, {
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
    return document;
  } catch (cause) {
    throw new OverlayError((await isEncrypted(bytes)) ? 'SOURCE_ENCRYPTED' : 'SOURCE_UNREADABLE', {
      cause,
    });
  }
}

/** The strict parse stops at the first unreadable object, before it can say why it is unreadable. */
async function isEncrypted(bytes: Uint8Array): Promise<boolean> {
  try {
    const lenient = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    return lenient.isEncrypted;
  } catch {
    return false;
  }
}

/** A library error while walking a broken file becomes the one refusal the caller handles. */
function reading<Result>(read: () => Result): Result {
  try {
    return read();
  } catch (cause) {
    throw new OverlayError('SOURCE_UNREADABLE', { cause });
  }
}

function frameOf(page: PDFPage): { box: Box; rotation: Rotation; shown: Size } {
  const box = visibleBox(page.getMediaBox(), page.getCropBox());
  const rotation = rotationOf(page.getRotation().angle);
  return { box, rotation, shown: displayedSize(box, rotation) };
}

/** The size of every page as a reader sees it, in the page's own units: what to render onto. */
export async function readPageFrames(source: Uint8Array): Promise<Size[]> {
  const document = await load(source);
  return reading(() => document.getPages().map((page) => frameOf(page).shown));
}

/** The item at `index`, which the checks before the loop guarantee to exist. */
function at<Item>(items: readonly Item[], index: number): Item {
  const item = items[index];
  if (item === undefined) throw new OverlayError('PAGE_MISMATCH');
  return item;
}

function assertPages(pageNumbers: readonly number[], sourcePages: number, overlayPages: number) {
  const inRange = pageNumbers.every(
    (number) => Number.isInteger(number) && number >= 1 && number <= sourcePages,
  );
  if (!inRange || new Set(pageNumbers).size !== pageNumbers.length) {
    throw new OverlayError('PAGE_MISMATCH');
  }
  if (pageNumbers.length !== overlayPages) throw new OverlayError('PAGE_MISMATCH');
}

/**
 * The content streams the file itself gives a page. Read before the library normalises the page:
 * it then adds `q` and `Q` streams that every page shares, which must never be removed.
 */
function fileContentRefs(page: PDFPage): PDFRef[] {
  const entry = page.node.get(PDFName.of('Contents'));
  const target = page.node.context.lookup(entry);
  const entries = target instanceof PDFArray ? target.asArray() : [entry];
  return entries.filter((item): item is PDFRef => item instanceof PDFRef);
}

/**
 * The page's own drawing becomes a form, which has a graphics state of its own. Wrapping it in
 * `q … Q` is not enough: a drawing that closes a state it never opened would move the overlay.
 */
async function isolateDrawing(document: PDFDocument, page: PDFPage): Promise<PDFRef | undefined> {
  if (page.node.normalizedEntries().Contents === undefined) return undefined;
  const { x, y, width, height } = page.getMediaBox();
  const form = await document.embedPage(
    page,
    { left: x, bottom: y, right: x + width, top: y + height },
    [1, 0, 0, 1, 0, 0],
  );
  await form.embed();
  return form.ref;
}

/** Replaces the page's content: its own drawing, then the overlay, each in a state of its own. */
function redraw(
  document: PDFDocument,
  page: PDFPage,
  drawing: PDFRef | undefined,
  overlay: PDFEmbeddedPage,
): void {
  const { box, rotation } = frameOf(page);
  const matrix = placementMatrix(box, rotation, overlay).join(' ');
  const source = drawing === undefined ? '' : 'q /PmSource Do Q\n';
  const content = document.context.stream(`${source}q ${matrix} cm /PmMarkup Do Q\n`);
  const forms = { PmMarkup: overlay.ref, ...(drawing && { PmSource: drawing }) };
  page.node.set(PDFName.of('Contents'), document.context.register(content));
  page.node.set(PDFName.of('Resources'), document.context.obj({ XObject: forms }));
}

export async function composeOverlay({
  source,
  overlay,
  pageNumbers,
}: ComposeJob): Promise<Uint8Array> {
  const [document, marks] = await Promise.all([load(source), load(overlay)]);
  const pages = reading(() => document.getPages());
  assertPages(pageNumbers, pages.length, marks.getPageCount());
  const overlays = await document.embedPages(marks.getPages());

  const marked = new Set(pageNumbers.map((number) => at(pages, number - 1)));
  const stillUsed = new Set(pages.filter((page) => !marked.has(page)).flatMap(fileContentRefs));
  const replaced = new Set<PDFRef>();
  try {
    for (const [index, number] of pageNumbers.entries()) {
      const page = at(pages, number - 1);
      const own = fileContentRefs(page);
      redraw(document, page, await isolateDrawing(document, page), at(overlays, index));
      own.forEach((ref) => replaced.add(ref));
    }
  } catch (cause) {
    throw cause instanceof OverlayError ? cause : new OverlayError('SOURCE_UNREADABLE', { cause });
  }
  // The old streams would otherwise stay in the file and double it.
  replaced.forEach((ref) => {
    if (!stillUsed.has(ref)) document.context.delete(ref);
  });
  return document.save({ updateFieldAppearances: false });
}
