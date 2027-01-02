import { describe, expect, it } from 'vitest';
import { RECOGNISED_PAGES_PER_FILE, scannedPages } from './scanned-pages.js';

const text = (pageNo: number) => ({ pageNo, text: 'A page with words of its own.' });

describe('the pages that are pictures', () => {
  it('are those without text, or with no more than a stamp', () => {
    const read = { pageCount: 4, pages: [text(1), { pageNo: 3, text: 'Page 3' }] };

    expect(scannedPages(read, 2_000)).toEqual({ batches: [[2, 3, 4]], truncated: false });
  });

  it('are none for a file with text on every page', () => {
    expect(scannedPages({ pageCount: 2, pages: [text(1), text(2)] }, 2_000).batches).toEqual([]);
  });

  it('come in batches of five', () => {
    const { batches } = scannedPages({ pageCount: 12, pages: [] }, 2_000);

    expect(batches.map((batch) => batch.length)).toEqual([5, 5, 2]);
  });

  it('stop at the limit of a file, and say so', () => {
    const { batches, truncated } = scannedPages({ pageCount: 500, pages: [] }, 2_000);

    expect(batches.flat()).toHaveLength(RECOGNISED_PAGES_PER_FILE);
    expect(truncated).toBe(true);
  });

  it('are not looked for past the pages that were read', () => {
    expect(scannedPages({ pageCount: 9, pages: [] }, 2).batches).toEqual([[1, 2]]);
  });
});
