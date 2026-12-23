import { describe, expect, it } from 'vitest';
import { readDocument, type PdfDocumentLike } from './document.js';

interface Item {
  str: string;
  transform: number[];
  width: number;
  height: number;
}
const item = (str: string, x: number, y: number, size = 10): Item => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width: str.length * size * 0.5,
  height: size,
});

/** Pages of 1000 by 500, origin at the bottom left as in a PDF. */
function fake(
  pages: (Item[] | 'broken' | 'stuck')[],
  transform = [1, 0, 0, -1, 0, 500],
): PdfDocumentLike {
  return {
    numPages: pages.length,
    getPage: (number) => {
      const content = pages[number - 1];
      if (content === 'broken' || content === undefined) return Promise.reject(new Error('broken'));
      return Promise.resolve({
        getViewport: () => ({ width: 1000, height: 500, transform }),
        streamTextContent: () =>
          new ReadableStream({
            start(controller) {
              if (content === 'stuck') return;
              controller.enqueue({ items: content });
              controller.close();
            },
          }),
      });
    },
  };
}

const sheet = [item('DWG No', 800, 60), item('A-101', 800, 45)];

describe('reading a file', () => {
  it('answers each page, and a broken page does not stop the others', async () => {
    const results = await readDocument(fake([sheet, [], 'broken', sheet]));
    expect(
      results.map((result) => ('fields' in result ? result.fields.number?.value : result.notRead)),
    ).toEqual(['A-101', 'no_text', 'unreadable', 'A-101']);
  });

  it('places what it found as the page is seen, from the top left', async () => {
    const [result] = await readDocument(fake([sheet]));
    expect(result && 'fields' in result && result.fields.number?.box).toEqual({
      x: 0.8,
      y: 0.89,
      width: 0.025,
      height: 0.02,
    });
  });

  it('follows the rotation of a page, and leaves out text that does not read level', async () => {
    // A portrait page seen turned by a quarter: what was upright is now sideways.
    const [turned] = await readDocument(fake([sheet], [0, 1, 1, 0, 0, 0]));
    expect(turned).toEqual({ page: 1, notRead: 'no_text' });
  });

  it('leaves out pieces without a place', async () => {
    const [result] = await readDocument(
      fake([[{ str: 'A-101' } as Item, item('  ', 0, 0), item('x', Number.NaN, 0)]]),
    );
    expect(result).toEqual({ page: 1, notRead: 'no_text' });
  });

  it.each([
    ['pieces', { piecesPerPage: 1 }],
    ['characters', { charactersPerPage: 8 }],
  ])('gives up a page with too many %s', async (_what, limits) => {
    const results = await readDocument(fake([sheet]), limits);
    expect(results).toEqual([{ page: 1, notRead: 'too_much_text' }]);
  });

  it('reads no more pages than its limit, and says so once', async () => {
    const results = await readDocument(fake([sheet, sheet, sheet, sheet]), { pages: 2 });
    expect(results.map((result) => result.page)).toEqual([1, 2, 3]);
    expect(results[2]).toEqual({ page: 3, notRead: 'page_limit' });
  });

  it('stops waiting for a page when its time is up', async () => {
    const results = await readDocument(fake(['stuck', sheet]), { milliseconds: 30 });
    expect(results).toEqual([
      { page: 1, notRead: 'out_of_time' },
      { page: 2, notRead: 'out_of_time' },
    ]);
  });
});
