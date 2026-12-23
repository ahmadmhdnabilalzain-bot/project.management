/**
 * Where a print mark fits on a sheet without covering anything drawn (RULINGS §32): along the
 * bottom edge, else along the top. Coordinates are those of the sheet as the reader sees it, from
 * its bottom left corner. Arithmetic only.
 */
import type { Box, Size } from './placement.js';

/** What a site printer may not reach, so nothing of the mark is put there. */
const MARGIN = 12;
const GAP = 1;

const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

export function emptyBand(
  page: Size,
  block: Size,
  drawn: readonly Box[],
): { readonly x: number; readonly y: number } | undefined {
  for (const y of [MARGIN, page.height - MARGIN - block.height]) {
    const row = drawn.filter((box) => box.y < y + block.height && y < box.y + box.height);
    const starts = [MARGIN, ...row.map((box) => box.x + box.width + GAP)];
    starts.sort((a, b) => a - b);
    for (const x of starts) {
      const place = { x, y, ...block };
      const fits = x >= MARGIN && x + block.width <= page.width - MARGIN && y >= MARGIN;
      if (fits && !row.some((box) => overlaps(place, box))) return { x, y };
    }
  }
  return undefined;
}
