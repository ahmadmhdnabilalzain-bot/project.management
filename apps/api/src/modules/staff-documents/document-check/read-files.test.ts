import { describe, expect, it } from 'vitest';
import { createTurns } from '../../../platform/process/turns.js';
import type { DocumentText } from '../../../platform/documents/text/index.js';
import { type CheckedFile, MOST_FILES, readFiles } from './read-files.js';

const BYTES = Buffer.from('%PDF-1.7');
const file = {
  storageKey: 'key',
  sha256: '86edbaa24831badfa0a8b04bb410141e2ee4182b6d0014493fe262a7a331c20b',
  contentType: 'application/pdf',
};

/** A PDF as the text reader answers: it lists only the pages that hold text. */
async function read(text: DocumentText, files: readonly CheckedFile[] = [file]) {
  const recognised: number[] = [];
  const result = await readFiles(
    {
      reader: { read: () => Promise.resolve(text) },
      recognise: (_source, pageNo) => {
        recognised.push(pageNo);
        return Promise.resolve(`scan of page ${String(pageNo)}`);
      },
      turns: createTurns(),
      storage: { readBytes: () => Promise.resolve(BYTES) },
      maxSourceBytes: 1_000,
    },
    files,
    new AbortController().signal,
  );
  return { ...result, recognised };
}

describe('reading the files of a paper', () => {
  it('reads every page of a scan as a picture', async () => {
    const result = await read({ pageCount: 2, pages: [], truncated: false });

    expect(result.recognised).toEqual([1, 2]);
    expect(result.text).toContain('scan of page 2');
    expect(result.partial).toBe(false);
  });

  it('reads as pictures only the pages without text', async () => {
    const pages = [
      { pageNo: 2, text: 'a typed page with more than a few words of its own, as a text page has' },
    ];
    const result = await read({ pageCount: 3, pages, truncated: false });

    expect(result.recognised).toEqual([1, 3]);
    expect(result.text).toContain(
      'a typed page with more than a few words of its own, as a text page has',
    );
  });

  it('says that a scanned page further on was not read', async () => {
    const result = await read({ pageCount: 5, pages: [], truncated: false });

    expect(result.recognised).toEqual([1, 2, 3]);
    expect(result.partial).toBe(true);
  });

  it('does not take the page count of a hostile file at its word', async () => {
    const result = await read({ pageCount: 4_000_000_000, pages: [], truncated: true });

    expect(result.recognised).toEqual([1, 2, 3]);
    expect(result.partial).toBe(true);
  });

  it('says that it did not read the files past the most it reads', async () => {
    const page = { pageNo: 1, text: 'a typed page with more than a few words of its own' };
    const text = { pageCount: 1, pages: [page], truncated: false };

    const all = await read(text, Array<CheckedFile>(MOST_FILES).fill(file));
    const more = await read(text, Array<CheckedFile>(MOST_FILES + 1).fill(file));

    expect(all.partial).toBe(false);
    expect(more.partial).toBe(true);
    expect(more.files).toBe(MOST_FILES + 1);
  });
});
