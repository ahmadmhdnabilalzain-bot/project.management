import { degrees, PDFDocument, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildPageRenderer } from '../../../../test/support/ocr-build.js';
import { createInkProbe, type InkProbe } from './ink-probe.js';

const BOX = { width: 128, height: 102 };
let probe: InkProbe;
let framed: Uint8Array;
let turned: Uint8Array;

/**
 * A sheet as a CAD plot is: one border round it all (a single path), words at the top left, a
 * hairline low on the right and a white patch that draws nothing.
 */
async function sheet(rotation = 0): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const page = document.addPage([842, 595]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const black = rgb(0, 0, 0);
  page.drawRectangle({ x: 20, y: 20, width: 802, height: 555, borderColor: black, borderWidth: 1 });
  page.drawText('GENERAL NOTES', { x: 40, y: 540, size: 14, font });
  page.drawLine({ start: { x: 600, y: 120 }, end: { x: 800, y: 120 }, thickness: 0.1 });
  page.drawRectangle({ x: 300, y: 200, width: 200, height: 150, color: rgb(1, 1, 1) });
  page.setRotation(degrees(rotation));
  return document.save();
}

/** The top left corner as a person sees it, from points measured the same way. */
const at = (left: number, top: number, width = 842, height = 595) => ({
  x: left / width,
  y: top / height,
  ...BOX,
});

beforeAll(async () => {
  probe = createInkProbe({ entry: await buildPageRenderer('ink-probe-test') });
  framed = await sheet();
  turned = await sheet(90);
});

describe('the ink probe', () => {
  it('finds the empty middle of a sheet that has a border round it', async () => {
    expect(await probe(framed, 1, at(200, 200))).toEqual({
      found: 'clear',
      page: { width: 842, height: 595 },
    });
    expect((await probe(framed, 1, at(340, 260))).found).toBe('clear');
  });

  it.each([
    ['words', at(30, 30)],
    ['a hairline', at(640, 420)],
    ['the border', at(0, 250)],
  ])('says a box over %s is taken', async (_what, box) => {
    expect((await probe(framed, 1, box)).found).toBe('marked');
  });

  it('measures a turned page as the reader sees it', async () => {
    const answer = await probe(turned, 1, at(250, 400, 595, 842));
    expect(answer).toEqual({ found: 'clear', page: { width: 595, height: 842 } });
  });

  it.each([
    ['a page that does not exist', 2, at(200, 200)],
    ['a box that leaves the sheet', 1, at(800, 200)],
    ['a box below the sheet', 1, at(200, 560)],
  ])('answers outside for %s', async (_what, page, box) => {
    expect(await probe(framed, page, box)).toEqual({ found: 'outside' });
  });
});
