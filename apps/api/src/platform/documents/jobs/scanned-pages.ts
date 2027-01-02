import type { PageText } from '../text/index.js';

/**
 * Which pages of a read file are pictures that still need reading, in batches. A page with fewer
 * characters of its own than this holds at most a page number or a stamp.
 */
const OWN_TEXT_CHARS = 16;
/** Pages read from pictures of one file; a longer scan is marked as cut short. */
export const RECOGNISED_PAGES_PER_FILE = 200;
export const PAGES_PER_BATCH = 5;

export interface ScannedPages {
  readonly batches: readonly (readonly number[])[];
  /** Some scanned pages are past the limit of a file. */
  readonly truncated: boolean;
}

export function scannedPages(
  { pageCount, pages }: { readonly pageCount: number; readonly pages: readonly PageText[] },
  maxPages: number,
): ScannedPages {
  const own = new Map(pages.map((page) => [page.pageNo, page.text.length]));
  const scanned: number[] = [];
  for (let pageNo = 1; pageNo <= Math.min(pageCount, maxPages); pageNo += 1) {
    if ((own.get(pageNo) ?? 0) < OWN_TEXT_CHARS) scanned.push(pageNo);
  }
  const kept = scanned.slice(0, RECOGNISED_PAGES_PER_FILE);
  const batches: number[][] = [];
  for (let from = 0; from < kept.length; from += PAGES_PER_BATCH) {
    batches.push(kept.slice(from, from + PAGES_PER_BATCH));
  }
  return { batches, truncated: kept.length < scanned.length };
}
