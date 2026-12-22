/**
 * Lays overlay pages over pages of an uploaded PDF. The source is untrusted: run this only through
 * `runCompose` (sandbox.ts), which bounds its time and memory.
 */
import {
  PDFDocument,
  type PDFEmbeddedPage,
  PDFName,
  type PDFPage,
  type PDFRef,
} from '@cantoo/pdf-lib';
import { assertDrawableForm, printedAnnotations, type Stamped } from './annotations.js';
import { OverlayError } from './errors.js';
import { pageTreeNodes } from './page-tree.js';
import { sanitize } from './sanitize.js';
import {
  type Box,
  displayedSize,
  type Matrix,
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
    pageTreeNodes(document);
    return document;
  } catch (cause) {
    if (cause instanceof OverlayError) throw cause;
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
    if (cause instanceof OverlayError) throw cause;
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

/** Replaces the page's content: its drawing, its printed annotations, then the overlay. */
function redraw(
  document: PDFDocument,
  page: PDFPage,
  drawing: PDFRef | undefined,
  annotations: readonly Stamped[],
  overlay: PDFEmbeddedPage | undefined,
): void {
  const forms: Record<string, PDFRef> = {};
  const operators: string[] = [];
  const draw = (key: string, form: PDFRef, matrix?: Matrix): void => {
    forms[key] = form;
    const place = matrix === undefined ? '' : `${matrix.join(' ')} cm `;
    operators.push(`q ${place}/${key} Do Q\n`);
  };
  if (drawing !== undefined) draw('PmSource', drawing);
  annotations.forEach(({ form, matrix }, i) => {
    draw(`PmNote${String(i)}`, form, matrix);
  });
  if (overlay !== undefined) {
    const { box, rotation } = frameOf(page);
    draw('PmMarkup', overlay.ref, placementMatrix(box, rotation, overlay));
  }
  const content = document.context.stream(operators.join(''));
  page.node.set(PDFName.of('Contents'), document.context.register(content));
  page.node.set(PDFName.of('Resources'), document.context.obj({ XObject: forms }));
}

async function flattenPages(
  document: PDFDocument,
  overlays: ReadonlyMap<PDFPage, PDFEmbeddedPage>,
): Promise<void> {
  for (const page of document.getPages()) {
    // Read before the drawing is embedded: that step rewrites the page's entries.
    const annotations = printedAnnotations(page, frameOf(page).rotation);
    const overlay = overlays.get(page);
    if (overlay === undefined && annotations.length === 0) continue;
    redraw(document, page, await isolateDrawing(document, page), annotations, overlay);
  }
}

/**
 * The source with its printed annotations and the overlay as part of each page, and nothing
 * interactive left.
 */
export async function composeOverlay({
  source,
  overlay,
  pageNumbers,
}: ComposeJob): Promise<Uint8Array> {
  const [document, marks] = await Promise.all([load(source), load(overlay)]);
  const pages = reading(() => document.getPages());
  assertPages(pageNumbers, pages.length, marks.getPageCount());
  reading(() => {
    assertDrawableForm(document);
  });
  const forms = await document.embedPages(marks.getPages());
  const overlays = new Map(
    pageNumbers.map((number, index) => [at(pages, number - 1), at(forms, index)]),
  );

  try {
    await flattenPages(document, overlays);
    // Written now, so that the clean-up sees what they point at.
    await Promise.all(forms.map((form) => form.embed()));
    sanitize(document);
  } catch (cause) {
    throw cause instanceof OverlayError ? cause : new OverlayError('SOURCE_UNREADABLE', { cause });
  }
  return document.save({ updateFieldAppearances: false });
}
