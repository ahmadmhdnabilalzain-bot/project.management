/** The controlled print copy, made by the sandboxed compositor on pages we draw here. */
import { readFile } from 'node:fs/promises';
import { PDFDocument, degrees, rgb } from '@cantoo/pdf-lib';
import { FONT_DIRECTORY } from '@pm/doc-templates';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PrintFonts, PrintMark } from '../../src/platform/documents/overlay/print-copy.js';
import {
  createOverlayCompositor,
  type PrintCompositor,
} from '../../src/platform/documents/overlay/sandbox.js';
import { buildCompositor } from '../support/overlay-build.js';
import { seenText } from '../support/overlay-fixtures.js';

const A1 = [2384, 1684] as const;
let compositor: PrintCompositor;
let fonts: PrintFonts;

const mark: PrintMark = {
  lines: [
    'UNCONTROLLED WHEN PRINTED · TWR1-DR-001 · Rev C01',
    'Printed 2026-12-23 14:05 (UAE) by محمد عبد الله',
  ],
  qrText: 'https://client.example/projects/p/document-control/drawings/d?rev=r',
};

beforeAll(async () => {
  compositor = createOverlayCompositor({ entry: await buildCompositor('print') });
  const font = (name: string) => readFile(new URL(name, FONT_DIRECTORY));
  fonts = {
    regular: await font('IBMPlexSans_400Regular.ttf'),
    bold: await font('IBMPlexSans_700Bold.ttf'),
    arabic: await font('Alexandria_400Regular.ttf'),
    arabicBold: await font('Alexandria_700Bold.ttf'),
  };
}, 120_000);

/** An A1 sheet with a frame 30 pt inside its edges and a title block at the bottom right. */
async function sheet(options: { full?: boolean; rotate?: number } = {}): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const page = document.addPage([...A1]);
  const [width, height] = A1;
  const inset = options.full === true ? 2 : 90;
  page.drawRectangle({
    x: inset,
    y: inset,
    width: width - 2 * inset,
    height: height - 2 * inset,
    borderColor: rgb(0, 0, 0),
    borderWidth: 2,
  });
  page.drawText('TITLE BLOCK', { x: width - 400, y: 120, size: 24 });
  if (options.rotate !== undefined) page.setRotation(degrees(options.rotate));
  return document.save();
}

const sizes = async (pdf: Uint8Array) =>
  (await PDFDocument.load(pdf)).getPages().map((page) => {
    const { width, height } = page.getCropBox();
    return [Math.round(width), Math.round(height)];
  });

const textOf = async (pdf: Uint8Array) => (await seenText(pdf)).map((seen) => seen.text).join(' ');

describe('the controlled print copy', () => {
  it('keeps the sheet’s size and puts the mark in its empty margin', async () => {
    const made = await compositor.printCopy({ canonical: await sheet(), mark, fonts });

    expect(made.stripPages).toBe(0);
    expect(await sizes(made.pdf)).toEqual([[...A1]]);
    const words = await textOf(made.pdf);
    expect(words).toContain('UNCONTROLLED WHEN PRINTED');
    expect(words).toContain('TWR1-DR-001');
    expect(words).toContain('100 mm check');
    expect(words).toContain('TITLE BLOCK');
  });

  it('adds a strip below a sheet that has no empty place, and leaves the drawing its size', async () => {
    const made = await compositor.printCopy({
      canonical: await sheet({ full: true }),
      mark,
      fonts,
    });

    expect(made.stripPages).toBe(1);
    expect(await sizes(made.pdf)).toEqual([[A1[0], A1[1] + 66]]);
  });

  it('grows a turned page at the bottom the reader sees', async () => {
    const source = await sheet({ full: true, rotate: 90 });

    const made = await compositor.printCopy({ canonical: source, mark, fonts });

    // Turned by 90 degrees, the reader's bottom is the stored right edge.
    expect(await sizes(made.pdf)).toEqual([[A1[0] + 66, A1[1]]]);
  });

  it.each([
    ['in the empty margin', false],
    ['on an added strip', true],
  ])('writes the notices above the mark %s', async (_where, full) => {
    const notices = ['No contract revision published yet', 'لم تُنشر مراجعة تعاقدية بعد'];

    const made = await compositor.printCopy({
      canonical: await sheet({ full }),
      mark: { ...mark, notices },
      fonts,
    });

    const seen = await seenText(made.pdf);
    const down = (words: string) => seen.find((text) => text.text.includes(words))?.down ?? NaN;
    // Measured from the top of the sheet: the warning is higher up than what it warns about.
    expect(down('No contract revision published yet')).toBeLessThan(down('UNCONTROLLED'));
    expect(down('UNCONTROLLED')).toBeLessThan(down('Printed 2026-12-23'));
    expect(made.stripPages).toBe(full ? 1 : 0);
  });

  it('writes the watermark of a superseded revision across the sheet', async () => {
    const made = await compositor.printCopy({
      canonical: await sheet(),
      mark: { ...mark, watermark: 'SUPERSEDED' },
      fonts,
    });

    expect(await textOf(made.pdf)).toContain('SUPERSEDED');
  });
});
