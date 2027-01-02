/**
 * The pieces of text of each sheet of a PDF, and where they stand. Runs only inside the
 * compositor process (sandbox.ts): a small file can unpack into gigabytes.
 */
import { getDocumentProxy } from 'unpdf';

/** Bounds of what is handed back to the process that asked. */
export const MAX_SHEET_ITEMS = 20_000;
export const MAX_ITEM_CHARS = 200;

export interface RawSheet {
  readonly width: number;
  readonly height: number;
  /** The matrix from the coordinates of the page to those of the page as it is shown. */
  readonly viewport: readonly number[];
  readonly items: readonly { readonly str: string; readonly transform: readonly number[] }[];
  /** More pieces of text than are handed back: what is missing here may be on the sheet. */
  readonly truncated: boolean;
}

/** No sheets for a file with more pages than `maxPages`: none of it is then spoken of. */
export async function readSheetWords(source: Uint8Array, maxPages: number): Promise<RawSheet[]> {
  const document = await getDocumentProxy(Uint8Array.from(source));
  try {
    if (document.numPages > maxPages) return [];
    const sheets: RawSheet[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const view = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      const kept: RawSheet['items'][number][] = [];
      let truncated = false;
      for (const item of items) {
        if (!('str' in item) || item.str.trim() === '') continue;
        if (kept.length >= MAX_SHEET_ITEMS) {
          truncated = true;
          break;
        }
        const transform = (item.transform as number[]).slice(0, 6);
        kept.push({ str: item.str.slice(0, MAX_ITEM_CHARS), transform });
      }
      sheets.push({
        width: view.width,
        height: view.height,
        viewport: view.transform,
        items: kept,
        truncated,
      });
    }
    return sheets;
  } finally {
    await document.loadingTask.destroy();
  }
}
