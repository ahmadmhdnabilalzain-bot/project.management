/** The latest revision a sheet's revision table lists, to check the title block against. */
import { isColumnHeader, labelIn } from './labels.js';
import type { TextPiece } from './types.js';
import { valueOf } from './values.js';

const MAX_ROWS = 40;

/** "B" after "A", "02" after "01", "C1" after "P03": a construction issue follows a preliminary. */
function compare(a: string, b: string): number {
  return a.length === b.length || /^[A-Z]\d/.test(a) ? a.localeCompare(b) : a.length - b.length;
}

export function revisionTable(lines: readonly TextPiece[]): string | undefined {
  // Found once: every comparison of a label would cost as much again.
  const columns = lines.filter((line) => isColumnHeader(line.text));
  if (columns.length === 0) return undefined;
  const header = lines.find(
    (line) =>
      columns.some((other) => Math.abs(other.box.y - line.box.y) < line.box.height * 0.6) &&
      labelIn(line.text)?.field === 'revision',
  );
  if (header === undefined) return undefined;
  const { x, y, width, height } = header.box;
  const column = lines
    .filter(
      (line) =>
        line !== header &&
        Math.abs(line.box.x - x) < Math.max(width, 0.012) &&
        Math.abs(line.box.y - y) < height * MAX_ROWS,
    )
    .toSorted((a, b) => Math.abs(a.box.y - y) - Math.abs(b.box.y - y));
  // Rows follow the header closely, above it or below it; a gap ends the table.
  const rows: string[] = [];
  for (const side of [1, -1]) {
    let last = y;
    for (const line of column) {
      if (Math.sign(line.box.y - y) !== side || Math.abs(line.box.y - last) > height * 4) continue;
      const value = valueOf('revision', line.text);
      if (value === undefined) break;
      rows.push(value.value);
      last = line.box.y;
    }
  }
  return rows.toSorted(compare).at(-1);
}
