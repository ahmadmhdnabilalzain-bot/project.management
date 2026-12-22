/**
 * The text of a PDF as often as the page holds it. The renderer prints the running footer on
 * every page and a table header on every page of its table. Left in, those copies would stand
 * in for text that was lost elsewhere.
 */
import { type RenderBundle, tableHeaderTexts } from '@pm/doc-templates';
import { type CharacterCounts, countCharacters } from './character-counts.js';
import type { PdfContent, TextRun } from './pdf-content.js';

const POINTS_PER_MM = 72 / 25.4;
/** Runs this close in height are one line. */
const SAME_LINE_POINTS = 2;
/** A table header wraps onto at most this many lines. */
const MAX_HEADER_LINES = 3;

/** The runs of one page as lines, from the top of the page down. */
function linesOf(runs: readonly TextRun[]): string[] {
  const lines: string[][] = [];
  let lineY = Number.POSITIVE_INFINITY;
  for (const { y, text } of [...runs].sort((a, b) => b.y - a.y)) {
    if (text.trim() === '') continue;
    if (lineY - y > SAME_LINE_POINTS) lines.push([]);
    lines.at(-1)?.push(text);
    lineY = y;
  }
  return lines.map((line) => line.join(' '));
}

const sameCounts = (a: CharacterCounts, b: CharacterCounts): boolean =>
  a.size === b.size && [...a].every(([char, count]) => b.get(char) === count);

/** How many times adjacent lines of a page hold exactly the characters of the header. */
function copiesOf(header: CharacterCounts, lines: readonly string[]): number {
  let copies = 0;
  for (let first = 0; first < lines.length; first += 1) {
    for (let length = 1; length <= MAX_HEADER_LINES; length += 1) {
      const block = countCharacters(lines.slice(first, first + length).join(' '));
      if (!sameCounts(block, header)) continue;
      copies += 1;
      first += length - 1;
      break;
    }
  }
  return copies;
}

export function bodyCharacters(bundle: RenderBundle, content: PdfContent): CharacterCounts {
  const footerTop = bundle.bottomMarginMm * POINTS_PER_MM;
  const body = content.pages.map((runs) => runs.filter((run) => run.y >= footerTop));
  const counts = countCharacters(body.flatMap((runs) => runs.map((run) => run.text)).join(' '));
  const lines = body.map(linesOf);
  for (const header of tableHeaderTexts(bundle.indexHtml).map(countCharacters)) {
    const copies = lines.reduce((sum, page) => sum + copiesOf(header, page), 0);
    for (const [char, count] of header) {
      counts.set(char, (counts.get(char) ?? 0) - count * Math.max(copies - 1, 0));
    }
  }
  return counts;
}
