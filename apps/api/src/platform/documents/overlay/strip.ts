/**
 * Room for a stamp that covers nothing (RULINGS §32): the visible page grows downward, as the
 * reader sees it, and what is drawn stays where it was at its own scale.
 */
import { type PDFPage, PDFName } from '@cantoo/pdf-lib';
import { frameOf } from './load.js';
import { type Box, grownDownward } from './placement.js';

/** Boxes a print workflow trims to: left as they were, they would cut the strip off again. */
const TRIMMING = ['BleedBox', 'TrimBox', 'ArtBox'] as const;

/**
 * Grows the page by `height` below its displayed lower edge and returns what was visible before,
 * so that the drawing is clipped to it: content that was cropped away must not appear in the
 * strip.
 */
export function addStrip(page: PDFPage, height: number): Box {
  const { box, rotation } = frameOf(page);
  const grown = grownDownward(box, rotation, height);
  const media = page.getMediaBox();
  const left = Math.min(media.x, grown.x);
  const bottom = Math.min(media.y, grown.y);
  const right = Math.max(media.x + media.width, grown.x + grown.width);
  const top = Math.max(media.y + media.height, grown.y + grown.height);
  page.setMediaBox(left, bottom, right - left, top - bottom);
  page.setCropBox(grown.x, grown.y, grown.width, grown.height);
  for (const name of TRIMMING) page.node.delete(PDFName.of(name));
  return box;
}
