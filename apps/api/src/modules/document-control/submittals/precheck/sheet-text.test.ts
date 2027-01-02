import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createOverlayCompositor,
  type SheetTextReader,
} from '../../../../platform/documents/overlay/sandbox.js';
import { buildCompositor } from '../../../../../test/support/overlay-build.js';
import { OverlayError } from '../../../../platform/documents/overlay/errors.js';
import { MAX_CHECKED_PAGES, sheetsOf } from './sheet-text.js';

async function pdf(pages: number): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let number = 0; number < pages; number += 1) {
    document.addPage([1000, 700]).drawText('Rev', { x: 700, y: 40, size: 9, font });
  }
  return document.save();
}

/** A few hundred kilobytes that unpack into text without end. */
async function bomb(): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const page = document.addPage([1000, 700]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  page.node.setFontDictionary(PDFName.of('F'), font.ref);
  const line = `BT /F 1 Tf (${randomBytes(8).toString('hex')}) Tj ET\n`;
  const stream = deflateSync(Buffer.from(line.repeat(4_000_000)));
  const contents = document.context.stream(stream, { Filter: 'FlateDecode' });
  page.node.set(PDFName.of('Contents'), document.context.register(contents));
  return document.save();
}

let reader: SheetTextReader;

beforeAll(async () => {
  const entry = await buildCompositor('sheet-text');
  reader = createOverlayCompositor({
    entry,
    limits: { timeoutMs: 20_000, maxMemoryBytes: 300 * 1024 * 1024 },
  });
}, 120_000);

describe('the words of the sheets of a PDF', () => {
  it('are where they stand, from the foot of the sheet', async () => {
    const { sheets, fault } = await sheetsOf(await pdf(1), reader);

    expect(fault).toBeNull();
    expect(sheets).toEqual([
      { width: 1000, height: 700, words: [{ text: 'Rev', x: 700, y: 40, size: 9, turn: 0 }] },
    ]);
  });

  it('are not read from a file that is no PDF', async () => {
    const read = await sheetsOf(new TextEncoder().encode('not a drawing'), reader);

    expect(read).toEqual({
      sheets: [],
      fault: 'InvalidPDFException',
      error: expect.any(OverlayError) as unknown,
    });
  });

  it('are not read from a file with too many sheets', async () => {
    const read = await sheetsOf(await pdf(MAX_CHECKED_PAGES + 1), reader);

    expect(read).toEqual({ sheets: [], fault: null });
  });

  it('are given up on a file that unpacks past the memory the reader is allowed', async () => {
    const { sheets, fault } = await sheetsOf(await bomb(), reader);

    expect(sheets).toEqual([]);
    expect(['MEMORY_LIMIT', 'TIME_LIMIT']).toContain(fault);
  }, 60_000);

  it('are not read when the reader itself gives up, which is said and does not throw', async () => {
    const cause = new Error('the process ended');
    const broken: SheetTextReader = {
      sheetWords: () => Promise.reject(new OverlayError('FAILED', { cause })),
    };

    const read = await sheetsOf(await pdf(1), broken);

    expect(read).toMatchObject({ sheets: [], fault: 'FAILED' });
    expect(read.error).toBeInstanceOf(OverlayError);
  });

  it('let a failure of the reader itself show', async () => {
    const broken: SheetTextReader = { sheetWords: () => Promise.reject(new Error('no process')) };

    await expect(sheetsOf(await pdf(1), broken)).rejects.toThrow('no process');
  });
});

describe('a sheet with more text than is handed back', () => {
  it('is not checkable, rather than missing what was cut off', async () => {
    const cut = {
      width: 10,
      height: 10,
      viewport: [1, 0, 0, -1, 0, 10],
      items: [],
      truncated: true,
    };

    const read = await sheetsOf(new Uint8Array(), { sheetWords: () => Promise.resolve([cut]) });

    expect(read).toEqual({ sheets: [], fault: 'TOO_MUCH_TEXT' });
  });
});
