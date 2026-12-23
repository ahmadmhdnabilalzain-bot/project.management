/** Writes a page anew: its drawing, what is to lie on it, then the overlay. */
import {
  type PDFDocument,
  type PDFEmbeddedPage,
  PDFName,
  type PDFPage,
  type PDFRef,
  PDFStream,
} from '@cantoo/pdf-lib';
import type { Stamped } from './annotations.js';
import { frameOf } from './load.js';
import { type Box, type Matrix, placementMatrix } from './placement.js';

/**
 * The page's own drawing becomes a form, which has a graphics state of its own. The page's
 * colour space goes with it, so that it cannot recolour what is drawn over it.
 */
async function isolateDrawing(document: PDFDocument, page: PDFPage): Promise<PDFRef | undefined> {
  if (page.node.normalizedEntries().Contents === undefined) return undefined;
  const group = page.node.get(PDFName.of('Group'));
  const { x, y, width, height } = page.getMediaBox();
  const form = await document.embedPage(
    page,
    { left: x, bottom: y, right: x + width, top: y + height },
    [1, 0, 0, 1, 0, 0],
  );
  await form.embed();
  if (group !== undefined) {
    document.context.lookup(form.ref, PDFStream).dict.set(PDFName.of('Group'), group);
    page.node.delete(PDFName.of('Group'));
  }
  return form.ref;
}

/**
 * Replaces the page's content. `flattened` is drawn above the source, `overlay` above that.
 * `clip` keeps the source inside what was visible before the page grew.
 */
export async function redraw(
  document: PDFDocument,
  page: PDFPage,
  flattened: readonly Stamped[],
  overlay?: PDFEmbeddedPage,
  clip?: Box,
): Promise<void> {
  const drawing = await isolateDrawing(document, page);
  const forms: Record<string, PDFRef> = {};
  const operators: string[] = [];
  const draw = (key: string, form: PDFRef, matrix?: Matrix): void => {
    forms[key] = form;
    const place = matrix === undefined ? '' : `${matrix.join(' ')} cm `;
    operators.push(`q ${place}/${key} Do Q\n`);
  };
  if (clip !== undefined) {
    operators.push(`q ${clip.x} ${clip.y} ${clip.width} ${clip.height} re W n\n`);
  }
  if (drawing !== undefined) draw('PmSource', drawing);
  if (clip !== undefined) operators.push('Q\n');
  flattened.forEach(({ form, matrix }, i) => {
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
