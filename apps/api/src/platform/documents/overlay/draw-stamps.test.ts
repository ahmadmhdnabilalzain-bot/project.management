import { PDFDocument } from '@cantoo/pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { type SheetStamp, stampEmbedder } from './draw-stamps.js';

const picture = createCanvas(10, 8).toBuffer('image/png');
const sheet = { width: 800, height: 600 };
const stamp = (page: number, imageKey: string): SheetStamp => ({
  page,
  x: 0.25,
  y: 0.5,
  width: 0.125,
  height: 0.25,
  image: picture,
  imageKey,
  lines: ['Alpha'],
});

describe('the stamps of a print copy', () => {
  it('puts each picture into the file once', async () => {
    const stampsOfPage = stampEmbedder(await PDFDocument.create(), [
      stamp(1, 'a'),
      stamp(1, 'a'),
      stamp(2, 'a'),
      stamp(2, 'b'),
    ]);

    const [first, second] = [await stampsOfPage(1, sheet), await stampsOfPage(2, sheet)];

    expect(first[1]?.image).toBe(first[0]?.image);
    expect(second[0]?.image).toBe(first[0]?.image);
    expect(second[1]?.image).not.toBe(first[0]?.image);
  });

  it('measures from the bottom of the sheet, and gives a page only its own', async () => {
    const stampsOfPage = stampEmbedder(await PDFDocument.create(), [stamp(2, 'a')]);

    expect(await stampsOfPage(1, sheet)).toEqual([]);
    expect((await stampsOfPage(2, sheet))[0]?.place).toEqual({
      x: 200,
      y: 150,
      width: 100,
      height: 150,
    });
  });
});
