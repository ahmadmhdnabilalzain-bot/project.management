import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { MAX_CHECKED_PAGES, sheetsOf } from './sheet-text.js';

async function pdf(pages: number): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let number = 0; number < pages; number += 1) {
    document.addPage([1000, 700]).drawText('Rev', { x: 700, y: 40, size: 9, font });
  }
  return document.save();
}

describe('the words of the sheets of a PDF', () => {
  it('are where they stand, from the foot of the sheet', async () => {
    const [sheet] = await sheetsOf(await pdf(1));

    expect(sheet).toMatchObject({ width: 1000, height: 700 });
    expect(sheet?.words).toEqual([{ text: 'Rev', x: 700, y: 40, size: 9, turn: 0 }]);
  });

  it('are not read from a file that is no PDF', async () => {
    expect(await sheetsOf(new TextEncoder().encode('not a drawing'))).toEqual([]);
  });

  it('are not read from a file with too many sheets', async () => {
    expect(await sheetsOf(await pdf(MAX_CHECKED_PAGES + 1))).toEqual([]);
  });
});
