/**
 * Makes the canonical copy of an upload from qpdf's rewrite of it: what the reviewer is shown,
 * and what is later marked, stamped and signed. Everything a viewer draws is part of a page,
 * nothing interactive is left, and no page's drawing can reach past itself.
 */
import { assertDrawableForm, printedAnnotations } from './annotations.js';
import { balanceContent } from './balance.js';
import { OverlayError } from './errors.js';
import { fixLayers } from './layers.js';
import { frameOf, load, reading } from './load.js';
import { redraw } from './redraw.js';
import { sanitize } from './sanitize.js';

export interface Canonical {
  readonly canonical: Uint8Array;
  /** Layers that the file opens with hidden, and that therefore stay hidden. */
  readonly hiddenLayers: number;
}

export async function flattenSource(rewritten: Uint8Array): Promise<Canonical> {
  const document = await load(rewritten);
  reading(() => {
    assertDrawableForm(document);
  });
  let hiddenLayers: number;
  try {
    for (const page of document.getPages()) {
      // Read before the drawing is embedded: that step rewrites the page's entries.
      const annotations = printedAnnotations(page, frameOf(page).rotation);
      if (annotations.length > 0) await redraw(document, page, annotations);
    }
    hiddenLayers = fixLayers(document);
    sanitize(document);
    // Last: everything a viewer will draw is now where it will be drawn from.
    balanceContent(document);
  } catch (cause) {
    throw cause instanceof OverlayError ? cause : new OverlayError('SOURCE_UNREADABLE', { cause });
  }
  return { canonical: await document.save({ updateFieldAppearances: false }), hiddenLayers };
}
