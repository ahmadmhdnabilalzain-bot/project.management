/**
 * A stamp covers nothing (RULINGS §32): the page grows by a strip under what the reader sees,
 * and every pixel of the sheet as it was stays, on turned and cropped pages too. Judged by what
 * two renderers paint.
 */
import { degrees, PDFDocument, rgb } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createOverlayCompositor,
  type OverlayCompositor,
} from '../src/platform/documents/overlay/sandbox.js';
import { buildCompositor } from './support/overlay-build.js';
import { colourAt, type Picture, RENDERERS } from './support/overlay-pixels.js';

const STRIP = 60;
const black = rgb(0, 0, 0);

interface Sheet {
  readonly width: number;
  readonly height: number;
  readonly turn?: 0 | 90 | 180 | 270;
  /** Crops this much from each side, with solid black drawn in what is cropped away. */
  readonly crop?: number;
}

/** A drawing that uses its whole sheet: ink along every edge and a title block in each corner. */
async function drawing(sheets: readonly Sheet[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  for (const { width, height, turn = 0, crop = 0 } of sheets) {
    const page = document.addPage([width, height]);
    if (crop > 0) {
      page.drawRectangle({ x: 0, y: 0, width, height, color: black });
      page.drawRectangle({
        x: crop,
        y: crop,
        width: width - 2 * crop,
        height: height - 2 * crop,
        color: rgb(1, 1, 1),
      });
      page.setCropBox(crop, crop, width - 2 * crop, height - 2 * crop);
    }
    const [w, h] = [width - 2 * crop, height - 2 * crop];
    for (const [x, y] of [
      [0, 0],
      [w - 90, 0],
      [0, h - 40],
      [w - 90, h - 40],
    ] as const) {
      page.drawRectangle({
        x: crop + x,
        y: crop + y,
        width: 90,
        height: 40,
        borderColor: black,
        borderWidth: 3,
      });
      page.drawText('A-101 REV 2', { x: crop + x + 6, y: crop + y + 15, size: 11 });
    }
    page.drawLine({ start: { x: crop, y: crop }, end: { x: crop + w, y: crop + h }, thickness: 2 });
    page.setRotation(degrees(turn));
  }
  return document.save();
}

/** A page as tall as the sheet and its strip, with a red bar in the strip alone. */
async function marks(width: number, height: number): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const page = document.addPage([width, height + STRIP]);
  page.drawRectangle({ x: width - 80, y: 10, width: 60, height: 30, color: rgb(1, 0, 0) });
  return document.save();
}

/** The first pixel of the sheet's area that differs, away from the edge it now continues over. */
function changed(before: Picture, after: Picture): string | undefined {
  for (let y = 0; y < before.height - 1; y += 1) {
    for (let x = 0; x < before.width; x += 1) {
      const [a, b] = [(y * before.width + x) * 4, (y * after.width + x) * 4];
      for (let channel = 0; channel < 3; channel += 1) {
        if (before.data[a + channel] !== after.data[b + channel]) return `${x},${y}`;
      }
    }
  }
  return undefined;
}

let compositor: OverlayCompositor;

beforeAll(async () => {
  compositor = createOverlayCompositor({ entry: await buildCompositor('strip') });
}, 120_000);

async function stamped(sheets: readonly Sheet[]) {
  const { canonical } = await compositor.canonicalize(await drawing(sheets));
  const frames = await compositor.pageFrames(canonical);
  const [first] = frames;
  if (first === undefined) throw new Error('no page');
  const out = await compositor.compose({
    canonical,
    overlay: await marks(first.width, first.height),
    pageNumbers: [1],
    stripHeight: STRIP,
  });
  return { canonical, out, frames, after: await compositor.pageFrames(out) };
}

const CASES: readonly (readonly [string, Sheet])[] = [
  ['an A4 page', { width: 595, height: 842 }],
  ['a wide sheet', { width: 500, height: 300 }],
  ['a sheet turned by 90', { width: 500, height: 300, turn: 90 }],
  ['a sheet turned by 180', { width: 500, height: 300, turn: 180 }],
  ['a sheet turned by 270', { width: 500, height: 300, turn: 270 }],
  ['a cropped sheet', { width: 500, height: 300, crop: 40 }],
  ['a cropped sheet turned by 90', { width: 500, height: 300, turn: 90, crop: 40 }],
  ['a cropped sheet turned by 270', { width: 500, height: 300, turn: 270, crop: 40 }],
];

describe('the strip under a drawing', () => {
  it.each(CASES)('adds to %s and changes nothing on it', async (_name, sheet) => {
    const { canonical, out, frames, after } = await stamped([sheet]);
    const [was] = frames;
    if (was === undefined) throw new Error('no page');

    expect(after[0]).toEqual({ width: was.width, height: was.height + STRIP });
    for (const [name, paint] of Object.entries(RENDERERS)) {
      const [before, now] = [await paint(canonical, 1), await paint(out, 1)];
      expect(now.width, name).toBe(before.width);
      expect(changed(before, now), `${name}: the drawing`).toBeUndefined();
      // The bar is where the strip is, and nothing else came into the strip.
      expect(colourAt(now, was.width - 50, was.height + STRIP - 25), name).toBe('red');
      for (let x = 2; x < was.width - 90; x += 7) {
        for (let y = was.height + 2; y < was.height + STRIP - 1; y += 7) {
          expect(colourAt(now, x, y), `${name}: blank at ${x},${y}`).toBe('white');
        }
      }
    }
  });

  it('is added to the stamped page alone', async () => {
    const sheet = { width: 500, height: 300 };
    const { canonical, out, after } = await stamped([sheet, sheet, sheet]);

    expect(after.map(({ height }) => height)).toEqual([360, 300, 300]);
    for (const [name, paint] of Object.entries(RENDERERS)) {
      for (const page of [2, 3]) {
        const [before, now] = [await paint(canonical, page), await paint(out, page)];
        expect(now.height, name).toBe(before.height);
        expect(changed(before, now), `${name}: page ${page}`).toBeUndefined();
      }
    }
  });
});
