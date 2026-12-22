import { describe, expect, it } from 'vitest';
import { readPdfContent } from './pdf-content.js';

const TWO_PAGES = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Count 2/Kids[3 0 R 4 0 R]>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\n' +
    '4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n',
);

describe('readPdfContent', () => {
  const limits = (maxPages = 10, signal = new AbortController().signal) => ({ maxPages, signal });

  it('refuses_a_file_over_the_page_limit', async () => {
    await expect(readPdfContent(TWO_PAGES, limits(1))).rejects.toMatchObject({
      code: 'DOCGEN_EXPORT_TOO_LARGE',
    });
  });

  it('stops_when_the_render_is_cancelled', async () => {
    const read = readPdfContent(TWO_PAGES, limits(10, AbortSignal.abort()));
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('counts_the_pages_and_leaves_the_callers_bytes_alone', async () => {
    const bytes = Uint8Array.from(TWO_PAGES);
    await expect(readPdfContent(bytes, limits())).resolves.toMatchObject({
      pageCount: 2,
      fonts: [],
    });
    expect(bytes).toHaveLength(TWO_PAGES.length);
  });
});
