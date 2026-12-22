/**
 * Markup printed by the pinned renderer, laid over an Arabic and English drawing on rotated and
 * cropped pages: it lands where it was drawn, upright, and both keep their embedded fonts.
 */
import { degrees, PDFDocument } from '@cantoo/pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOverlayCompositor,
  type OverlayCompositor,
} from '../src/platform/documents/overlay/sandbox.js';
import { buildCompositor } from './support/overlay-build.js';
import { A1_LANDSCAPE, DRAWING_BODY, markupBody } from './support/overlay-drawing.js';
import { seenText, type SeenText } from './support/overlay-fixtures.js';
import { printPages } from './support/overlay-print.js';
import { inspectPdf } from './support/pdf-inspect.js';
import { type RendererFixture, startRenderer } from './support/renderer.js';

let compositor: OverlayCompositor;

/** The drawing as four pages: as printed, turned, turned and cropped, cropped. */
async function drawingSet(printed: Uint8Array): Promise<Uint8Array> {
  const source = await PDFDocument.load(printed);
  const out = await PDFDocument.create();
  for (let i = 0; i < 4; i += 1) {
    const [page] = await out.copyPages(source, [0]);
    if (page === undefined) throw new Error('the drawing has no page');
    out.addPage(page);
    if (i === 1) page.setRotation(degrees(90));
    if (i === 2) page.setRotation(degrees(270));
    if (i >= 2) page.setCropBox(150, 100, 1900, 1400);
  }
  return out.save();
}

const anchorOn = (seen: readonly SeenText[], page: number): SeenText => {
  const found = seen.find((item) => item.page === page && item.text.startsWith('ANCHOR'));
  if (found === undefined) throw new Error(`no anchor on page ${String(page)}`);
  return found;
};

let renderer: RendererFixture;

beforeAll(async () => {
  compositor = createOverlayCompositor({ entry: await buildCompositor('integration') });
  renderer = await startRenderer();
}, 600_000);

afterAll(async () => {
  await (renderer as RendererFixture | undefined)?.stop();
});

describe('flattening markup onto a drawing', () => {
  it('lands where it was drawn on rotated and cropped pages of a mixed-language sheet', async () => {
    const printed = await printPages(renderer, [{ ...A1_LANDSCAPE, body: DRAWING_BODY }]);
    const { canonical: source } = await compositor.canonicalize(await drawingSet(printed));
    const frames = await compositor.pageFrames(source);
    const overlay = await printPages(
      renderer,
      frames.map((frame) => ({ ...frame, body: markupBody(frame, 0.3, 0.45) })),
    );

    const out = await compositor.compose({ canonical: source, overlay, pageNumbers: [1, 2, 3, 4] });

    const alone = await seenText(overlay);
    const composed = await seenText(out);
    for (const page of [1, 2, 3, 4]) {
      const expected = anchorOn(alone, page);
      const actual = anchorOn(composed, page);
      // Where the renderer put it, to a quarter of a point on an A1 sheet.
      expect(actual.across).toBeCloseTo(expected.across, 3);
      expect(actual.down).toBeCloseTo(expected.down, 3);
      expect(actual.turn).toBe(0);
      // And that is where it was asked for: the left edge of the note.
      expect(actual.across).toBeCloseTo(0.3, 2);
    }
    for (const page of await inspectPdf(out)) {
      expect(page.fonts.length).toBeGreaterThanOrEqual(2);
      expect(page.fonts.filter((font) => !font.isEmbedded)).toEqual([]);
    }
  }, 120_000);
});
