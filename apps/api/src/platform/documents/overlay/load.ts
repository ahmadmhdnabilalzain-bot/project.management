/** Reading a file into the library, after qpdf has rewritten it. */
import { PDFDocument, PDFName, type PDFPage, PDFRawStream } from '@cantoo/pdf-lib';
import { OverlayError } from './errors.js';
import { pageTreeNodes } from './page-tree.js';
import {
  type Box,
  displayedSize,
  type Rotation,
  rotationOf,
  type Size,
  visibleBox,
} from './placement.js';

export async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    // A broken object is refused: a marked-up drawing that silently lost a part is worse than none.
    const document = await PDFDocument.load(bytes, {
      throwOnInvalidObject: true,
      updateMetadata: false,
    });
    plainEmptyStreams(document);
    pageTreeNodes(document);
    return document;
  } catch (cause) {
    if (cause instanceof OverlayError) throw cause;
    throw new OverlayError((await isEncrypted(bytes)) ? 'SOURCE_ENCRYPTED' : 'SOURCE_UNREADABLE', {
      cause,
    });
  }
}

/**
 * A stream that stores nothing may still name a filter, as qpdf writes it. The library cannot
 * unpack zero bytes, so the filter is taken away.
 */
function plainEmptyStreams(document: PDFDocument): void {
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream && object.contents.length === 0) {
      object.dict.delete(PDFName.of('Filter'));
      object.dict.delete(PDFName.of('DecodeParms'));
    }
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
export function reading<Result>(read: () => Result): Result {
  try {
    return read();
  } catch (cause) {
    if (cause instanceof OverlayError) throw cause;
    throw new OverlayError('SOURCE_UNREADABLE', { cause });
  }
}

export function frameOf(page: PDFPage): { box: Box; rotation: Rotation; shown: Size } {
  try {
    const box = visibleBox(page.getMediaBox(), page.getCropBox());
    const rotation = rotationOf(page.getRotation().angle);
    return { box, rotation, shown: displayedSize(box, rotation) };
  } catch (cause) {
    // The arithmetic says which pages it cannot place.
    if (cause instanceof RangeError) {
      throw new OverlayError('SOURCE_UNSUPPORTED_PAGE', { cause });
    }
    throw cause;
  }
}

/** The size of every page as a reader sees it, in the page's own units: what to render onto. */
export async function readPageFrames(source: Uint8Array): Promise<Size[]> {
  const document = await load(source);
  return reading(() => document.getPages().map((page) => frameOf(page).shown));
}
