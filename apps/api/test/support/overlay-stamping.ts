/** Takes a source through both steps and judges the stamped page by its pixels. */
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { expect } from 'vitest';
import { createOverlayCompositor } from '../../src/platform/documents/overlay/sandbox.js';
import { buildCompositor } from './overlay-build.js';
import { colourAt, RENDERERS } from './overlay-pixels.js';

export type StampHarness = Awaited<ReturnType<typeof stampHarness>>;

export async function stampHarness(build: string) {
  const compositor = createOverlayCompositor({ entry: await buildCompositor(build) });

  /** A red stamp on the right half, 120 to 180 across and down on a 200 point page. */
  async function stampFor(frames: readonly { width: number; height: number }[]) {
    const document = await PDFDocument.create();
    for (const { width, height } of frames) {
      document
        .addPage([width, height])
        .drawRectangle({ x: 120, y: 20, width: 60, height: 60, color: rgb(1, 0, 0) });
    }
    return document.save();
  }

  async function stamped(source: Uint8Array) {
    const { canonical, hiddenLayers } = await compositor.canonicalize(source);
    const frames = await compositor.pageFrames(canonical);
    const out = await compositor.compose({
      canonical,
      overlay: await stampFor(frames),
      pageNumbers: frames.map((_, i) => i + 1),
    });
    return { canonical, hiddenLayers, out, pages: frames.length };
  }

  return { compositor, stampFor, stamped };
}

/** The square, the stamp and the blank corner, as each renderer paints them. */
export async function expectDrawingAndStamp(out: Uint8Array, page = 1): Promise<void> {
  for (const [name, render] of Object.entries(RENDERERS)) {
    const picture = await render(out, page);
    expect(colourAt(picture, 60, 140), `${name}: the drawing`).toBe('black');
    expect(colourAt(picture, 122, 122), `${name}: the stamp`).toBe('red');
    expect(colourAt(picture, 178, 178), `${name}: the stamp`).toBe('red');
    expect(colourAt(picture, 100, 30), `${name}: blank paper`).toBe('white');
  }
}
