import { join } from 'node:path';
import { readFile, copyFile } from 'node:fs/promises';
import { PDFDocument } from '@cantoo/pdf-lib';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as Confine from '../../process/confine.js';
import { confined } from '../../process/confine.js';
import { buildPageRenderer } from '../../../../test/support/ocr-build.js';
import { withFolder } from '../overlay/workspace.js';
import { recognisedText } from './recognised-text.js';
import { readPicture } from './tesseract.js';
import { arabicReadingProblem } from './arabic-check.js';
import { recognitionProblem } from './problem.js';
import {
  createPageRecognizer,
  DEFAULT_RENDER_LIMITS,
  DEFAULT_TESSERACT_LIMITS,
  type PageRecognizer,
} from './recognizer.js';

// The real launcher, watched: it shows what each program may touch.
vi.mock('../../process/confine.js', async (load) => {
  const real = await load<typeof Confine>();
  return { ...real, confined: vi.fn(real.confined) };
});

const TESSERACT = '/usr/bin/tesseract';
const FONT = fileURLToPath(
  new URL(
    '../../../../../../packages/doc-templates/fonts/Alexandria_400Regular.ttf',
    import.meta.url,
  ),
);

let entry: URL;
let recognise: PageRecognizer;
let scan: Uint8Array;

/** A PDF whose pages are pictures of the lines, as a scanner makes. */
async function scanOf(...pages: string[][]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  for (const lines of pages) {
    const canvas = createCanvas(1240, 1754);
    const pen = canvas.getContext('2d');
    pen.fillStyle = 'white';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.fillStyle = 'black';
    pen.font = '32px Scanned';
    lines.forEach((line, i) => {
      pen.fillText(line, 600, 200 + i * 90);
    });
    const picture = await document.embedPng(canvas.toBuffer('image/png'));
    document.addPage([595, 842]).drawImage(picture, { x: 0, y: 0, width: 595, height: 842 });
  }
  return document.save();
}

beforeAll(async () => {
  GlobalFonts.registerFromPath(FONT, 'Scanned');
  entry = await buildPageRenderer('recognizer-test');
  recognise = createPageRecognizer({ tesseractPath: TESSERACT, entry });
  scan = await scanOf(['Bituminous membrane'], ['الحجر الطبيعي']);
});

describe('the text of a scanned page', () => {
  it('is read in English', async () => {
    expect(await recognise(scan, 1)).toContain('Bituminous membrane');
  }, 60_000);

  it('is drawn and read by programs that may write only the folder of that page', async () => {
    vi.mocked(confined).mockClear();

    await recognise(scan, 1);

    const [drawing, reading] = vi.mocked(confined).mock.calls;
    expect(vi.mocked(confined).mock.calls).toHaveLength(2);
    expect(drawing?.[2].write).toHaveLength(1);
    expect(reading?.[0]).toBe(TESSERACT);
    expect(reading?.[2].write).toEqual(drawing?.[2].write);
  }, 60_000);

  it('is read in Arabic, page by page', async () => {
    const read = await recognise(scan, 2);

    expect(read).toContain('الحجر الطبيعي');
    expect(read).not.toContain('Bituminous');
  }, 60_000);

  it('is read from a JPEG 2000 picture, as some scanners save', async () => {
    const saved = await readFile(
      new URL('../../../../test/fixtures/jpeg2000-scan.pdf', import.meta.url),
    );

    expect(await recognise(saved, 1)).toContain('Bituminous membrane');
  }, 60_000);

  it('is read whole where the lettering is large', async () => {
    const heading = await readFile(
      new URL('../../../../test/fixtures/large-arabic-scan.pdf', import.meta.url),
    );

    const read = await recognise(heading, 1);

    expect(read).toContain('خرسانة مسلحة');
    expect(read).toContain('anemometer');
  }, 60_000);

  it('is not waited for beyond its time', async () => {
    const limited = createPageRecognizer({
      tesseractPath: TESSERACT,
      entry,
      tesseract: { ...DEFAULT_TESSERACT_LIMITS, timeoutMs: 1 },
    });

    await expect(limited(scan, 1)).rejects.toMatchObject({ code: 'TIME_LIMIT' });
  }, 60_000);

  it('is not drawn beyond the memory limit', async () => {
    const limited = createPageRecognizer({
      tesseractPath: TESSERACT,
      entry,
      render: { ...DEFAULT_RENDER_LIMITS, maxMemoryBytes: 32 * 1024 * 1024 },
    });

    await expect(limited(scan, 1)).rejects.toMatchObject({ code: 'MEMORY_LIMIT' });
  }, 60_000);

  it('says a file that is no PDF cannot be read', async () => {
    await expect(recognise(new TextEncoder().encode('no PDF'), 1)).rejects.toMatchObject({
      code: 'UNREADABLE',
    });
  }, 60_000);

  it('starts nothing for a caller that gave up', async () => {
    const gone = AbortSignal.abort(new Error('stopped'));

    await expect(recognise(scan, 1, gone)).rejects.toThrow('stopped');
  });
});

describe('whether a server can read scans', () => {
  it('can where the program and both languages are installed', async () => {
    expect(await recognitionProblem(TESSERACT)).toBeNull();
  });

  it('really reads Arabic with the installed program and the shipped picture', async () => {
    expect(await arabicReadingProblem(TESSERACT)).toBeNull();
  }, 60_000);

  it('keeps every line of a page on which the program as it comes loses one', async () => {
    const page = fileURLToPath(
      new URL('../../../../test/fixtures/arabic-three-lines.png', import.meta.url),
    );

    const text = await withFolder(async (folder) => {
      const picture = join(folder, 'page.png');
      await copyFile(page, picture);
      const read = await readPicture(
        folder,
        picture,
        { ...DEFAULT_TESSERACT_LIMITS, tesseractPath: TESSERACT, dpi: DEFAULT_RENDER_LIMITS.dpi },
        AbortSignal.timeout(DEFAULT_TESSERACT_LIMITS.timeoutMs),
      );
      return 'text' in read ? recognisedText(read.text) : read.code;
    });

    for (const line of ['بلاط السيراميك للأرضيات', 'شبكة الصرف الصحي', 'العزل المائي للأسطح']) {
      expect(text).toContain(line);
    }
  }, 60_000);

  it('says nothing of Arabic where no program can be confined, which is reported elsewhere', async () => {
    const unconfined = () => Promise.resolve('no confinement here');

    expect(await arabicReadingProblem('/nowhere/tesseract', unconfined)).toBeNull();
  });

  it('says what is needed where the program is missing', async () => {
    expect(await recognitionProblem('/nowhere/tesseract')).toContain('is needed');
  });
});
