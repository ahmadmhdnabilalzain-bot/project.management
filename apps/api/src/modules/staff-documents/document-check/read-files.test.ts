import { describe, expect, it } from 'vitest';
import { createTurns } from '../../../platform/process/turns.js';
import type { DocumentText } from '../../../platform/documents/text/index.js';
import { readFiles } from './read-files.js';

const BYTES = Buffer.from('%PDF-1.7');
const file = {
  storageKey: 'key',
  sha256: '86edbaa24831badfa0a8b04bb410141e2ee4182b6d0014493fe262a7a331c20b',
  contentType: 'application/pdf',
};

/** A PDF as the text reader answers: it lists only the pages that hold text. */
async function read(text: DocumentText) {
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
    [file],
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
    const pages = [{ pageNo: 2, text: 'typed page' }];
    const result = await read({ pageCount: 3, pages, truncated: false });

    expect(result.recognised).toEqual([1, 3]);
    expect(result.text).toContain('typed page');
  });

  it('says that a scanned page further on was not read', async () => {
    const result = await read({ pageCount: 5, pages: [], truncated: false });

    expect(result.recognised).toEqual([1, 2, 3]);
    expect(result.partial).toBe(true);
  });
});
