/**
 * Lays overlay pages over pages of a canonical copy (flatten.ts). Run this only through the
 * compositor (sandbox.ts), which bounds its time and memory.
 */
import { PDFDocument, type PDFEmbeddedPage, PDFName, type PDFPage } from '@cantoo/pdf-lib';
import { OverlayError } from './errors.js';
import { load } from './load.js';
import { redraw } from './redraw.js';
import { sanitize } from './sanitize.js';
import { addStrip } from './strip.js';

export interface ComposeJob {
  readonly canonical: Uint8Array;
  /** Page `i` of the overlay goes onto page `pageNumbers[i]` (from 1) of the copy. */
  readonly overlay: Uint8Array;
  readonly pageNumbers: readonly number[];
  /**
   * Set to add a strip of this height under each marked page: the overlay is as much taller
   * than the page, and what was drawn is not covered.
   */
  readonly stripHeight?: number;
}

/** The item at `index`, which the checks before the loop guarantee to exist. */
function at<Item>(items: readonly Item[], index: number): Item {
  const item = items[index];
  if (item === undefined) throw new OverlayError('PAGE_MISMATCH');
  return item;
}

function assertPages(pageNumbers: readonly number[], pages: number, overlayPages: number) {
  const inRange = pageNumbers.every(
    (number) => Number.isInteger(number) && number >= 1 && number <= pages,
  );
  if (!inRange || new Set(pageNumbers).size !== pageNumbers.length) {
    throw new OverlayError('PAGE_MISMATCH');
  }
  if (pageNumbers.length !== overlayPages) throw new OverlayError('PAGE_MISMATCH');
}

/** An annotation would be drawn over the stamp, so a copy that has one was not prepared. */
function assertCanonical(pages: readonly PDFPage[]): void {
  // The library writes an empty list on a page it has touched.
  const annotated = (page: PDFPage) => (page.node.Annots()?.size() ?? 0) > 0;
  if (pages.some(annotated)) {
    throw new OverlayError('NOT_CANONICAL');
  }
}

/** The overlay is printed by us, so whatever is wrong with it is our defect. */
async function loadOverlay(overlay: Uint8Array): Promise<PDFDocument> {
  try {
    const marks = await PDFDocument.load(overlay, { throwOnInvalidObject: true });
    const blank = marks.getPages().some((page) => !page.node.has(PDFName.of('Contents')));
    if (blank) throw new Error('an overlay page draws nothing');
    return marks;
  } catch (cause) {
    throw new OverlayError('OVERLAY_UNUSABLE', { cause });
  }
}

export async function composeOverlay({
  canonical,
  overlay,
  pageNumbers,
  stripHeight,
}: ComposeJob): Promise<Uint8Array> {
  const [document, marks] = await Promise.all([load(canonical), loadOverlay(overlay)]);
  const pages = document.getPages();
  assertCanonical(pages);
  assertPages(pageNumbers, pages.length, marks.getPageCount());

  let forms: PDFEmbeddedPage[];
  try {
    forms = await document.embedPages(marks.getPages());
  } catch (cause) {
    throw new OverlayError('OVERLAY_UNUSABLE', { cause });
  }
  try {
    for (const [index, number] of pageNumbers.entries()) {
      const page = at(pages, number - 1);
      const kept = stripHeight === undefined ? undefined : addStrip(page, stripHeight);
      await redraw(document, page, [], at(forms, index), kept);
    }
    // Written now, so that the clean-up sees what they point at.
    await Promise.all(forms.map((form) => form.embed()));
    sanitize(document);
  } catch (cause) {
    throw cause instanceof OverlayError ? cause : new OverlayError('SOURCE_UNREADABLE', { cause });
  }
  return document.save({ updateFieldAppearances: false });
}
