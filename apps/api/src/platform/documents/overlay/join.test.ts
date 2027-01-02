import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { joinPdfs } from './qpdf.js';

const LIMITS = { maxMemoryBytes: 512 * 2 ** 20, timeoutMs: 20_000 };

/** A PDF of blank pages of the given widths, by which each page is known again. */
async function pagesOf(...widths: number[]): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  for (const width of widths) document.addPage([width, 200]);
  return document.save();
}

const widthsOf = async (pdf: Uint8Array): Promise<number[]> =>
  (await PDFDocument.load(pdf)).getPages().map((page) => page.getWidth());

describe('joinPdfs', () => {
  it('gives the pages of every part, in the order of the parts', async () => {
    const parts = [await pagesOf(101), await pagesOf(202, 203), await pagesOf(304)];

    const joined = await joinPdfs(parts, LIMITS);

    expect(await widthsOf(joined)).toEqual([101, 202, 203, 304]);
  });

  it('gives the same bytes for the same parts', async () => {
    const parts = [await pagesOf(101), await pagesOf(202)];

    const [first, second] = [await joinPdfs(parts, LIMITS), await joinPdfs(parts, LIMITS)];

    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  });

  it('fails as a whole when one part is no PDF', async () => {
    const parts = [await pagesOf(101), Buffer.from('not a PDF')];

    await expect(joinPdfs(parts, LIMITS)).rejects.toMatchObject({ code: 'SOURCE_DAMAGED' });
  });

  it('refuses to join nothing', async () => {
    await expect(joinPdfs([], LIMITS)).rejects.toThrow('at least one part');
  });

  it('stops when the caller has stopped', async () => {
    const signal = AbortSignal.abort();

    await expect(joinPdfs([await pagesOf(101)], { ...LIMITS, signal })).rejects.toThrow();
  });
});
