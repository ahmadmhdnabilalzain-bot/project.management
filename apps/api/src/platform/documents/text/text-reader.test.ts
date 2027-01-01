import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as Confine from '../../process/confine.js';
import { confined } from '../../process/confine.js';
import { buildTextReader } from '../../../../test/support/text-build.js';
import { plainText } from './plain-text.js';
import { createTextReader, DEFAULT_TEXT_LIMITS, type TextReader } from './reader.js';

// The real launcher, watched: it shows when a process is started.
vi.mock('../../process/confine.js', async (load) => {
  const real = await load<typeof Confine>();
  return { ...real, confined: vi.fn(real.confined) };
});

const ARABIC_FONT = fileURLToPath(
  new URL(
    '../../../../../../packages/doc-templates/fonts/NotoSansArabic-Regular.ttf',
    import.meta.url,
  ),
);

let entry: URL;
let reader: TextReader;

beforeAll(async () => {
  entry = await buildTextReader('reader-test');
  reader = createTextReader({ entry });
});

async function pdf(...pages: string[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = document.addPage([600, 800]);
    if (text !== '') page.drawText(text, { x: 40, y: 700, size: 12, font });
  }
  return document.save();
}

describe('the text of a PDF', () => {
  it('is read page by page, and a page without text is left out', async () => {
    const read = await reader.read(await pdf('Podium waterproofing', '', 'Roof parapet'));

    expect(read).toEqual({
      pageCount: 3,
      truncated: false,
      pages: [
        { pageNo: 1, text: 'Podium waterproofing' },
        { pageNo: 3, text: 'Roof parapet' },
      ],
    });
  });

  it('gives Arabic as ordinary letters, in reading order', async () => {
    const document = await PDFDocument.create();
    document.registerFontkit(fontkit);
    const font = await document.embedFont(await readFile(ARABIC_FONT));
    document.addPage([600, 800]).drawText('واجهة', { x: 300, y: 700, size: 14, font });

    const read = await reader.read(await document.save());

    expect(read.pages).toEqual([{ pageNo: 1, text: 'واجهة' }]);
  });

  it('takes the Buffer that storage gives', async () => {
    const read = await reader.read(Buffer.from(await pdf('Podium')));

    expect(read.pages).toEqual([{ pageNo: 1, text: 'Podium' }]);
  });

  it('stops at the page limit and says so', async () => {
    const limited = createTextReader({ entry, limits: { ...DEFAULT_TEXT_LIMITS, maxPages: 2 } });

    const read = await limited.read(await pdf('one', 'two', 'three'));

    expect(read).toMatchObject({ pageCount: 3, truncated: true });
    expect(read.pages.map((page) => page.pageNo)).toEqual([1, 2]);
  });

  it('cuts a page at the text limit and says so', async () => {
    const limited = createTextReader({
      entry,
      limits: { ...DEFAULT_TEXT_LIMITS, maxPageChars: 5 },
    });

    const read = await limited.read(await pdf('waterproofing'));

    expect(read).toMatchObject({ truncated: true, pages: [{ pageNo: 1, text: 'water' }] });
  });

  it('cuts the file at its total text limit and says so', async () => {
    const limited = createTextReader({
      entry,
      limits: { ...DEFAULT_TEXT_LIMITS, maxTotalChars: 5 },
    });

    const read = await limited.read(await pdf('one', 'two', 'three'));

    expect(read).toMatchObject({
      truncated: true,
      pages: [
        { pageNo: 1, text: 'one' },
        { pageNo: 2, text: 'tw' },
      ],
    });
  });

  it('reads one file at a time, also after one that failed', async () => {
    const order: string[] = [];
    const { confined: start } = await vi.importActual<typeof Confine>('../../process/confine.js');
    vi.mocked(confined).mockImplementation((...args) => {
      order.push('start');
      return start(...args);
    });
    const document = await pdf('Podium');
    const one = createTextReader({ entry });

    await Promise.allSettled(
      [Buffer.from('not a pdf'), document].map((source) =>
        one.read(source).finally(() => order.push('end')),
      ),
    );

    expect(order).toEqual(['start', 'end', 'start', 'end']);
  });

  it.each([
    ['a file that is no PDF', 'UNREADABLE', {}, () => Promise.resolve(Buffer.from('not a pdf'))],
    ['a file over the size limit', 'SOURCE_TOO_LARGE', { maxSourceBytes: 100 }, () => pdf('x')],
    ['a run past the deadline', 'TIME_LIMIT', { timeoutMs: 1 }, () => pdf('x')],
    ['a run over the memory limit', 'MEMORY_LIMIT', { maxMemoryBytes: 1 }, () => pdf('x')],
  ])('refuses %s with %s', async (_name, code, limit, source) => {
    const limited = createTextReader({ entry, limits: { ...DEFAULT_TEXT_LIMITS, ...limit } });

    await expect(limited.read(await source())).rejects.toMatchObject({ code });
  });
});

describe('plain text', () => {
  // Some writers map Arabic glyphs to presentation forms; a search for ordinary letters needs them back.
  it('turns presentation forms and ligatures into ordinary letters, and spaces single', () => {
    const items = [
      { str: '\uFEED\uFE8D\uFE9F\uFEEC\uFE94', hasEOL: true },
      { str: '  o\uFB03ce ', hasEOL: false },
    ];

    expect(plainText(items)).toBe('\u0648\u0627\u062C\u0647\u0629 office');
  });
});
