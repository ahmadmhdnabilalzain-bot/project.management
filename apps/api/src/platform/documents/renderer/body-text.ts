/**
 * The text of a PDF as often as the page holds it. The renderer prints the running footer on
 * every page and a table header on every page of its table. Left in, those copies would stand
 * in for text that was lost elsewhere. Both must also be there: the footer on every page, the
 * header on every page that shows a row.
 */
import { footerText, pageText, type RenderBundle, tableHeaderTexts } from '@pm/doc-templates';
import { type CharacterCounts, compact, countCharacters } from './character-counts.js';
import type { ContentDefect } from './errors.js';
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

/** Runs of each page, split at the top of the bottom margin. */
function splitAtFooter(bundle: RenderBundle, content: PdfContent) {
  const footerTop = bundle.bottomMarginMm * POINTS_PER_MM;
  return content.pages.map((runs) => ({
    body: runs.filter((run) => run.y >= footerTop),
    footer: runs.filter((run) => run.y < footerTop),
  }));
}

const textOf = (runs: readonly TextRun[]): string => runs.map((run) => run.text).join(' ');

const holds = (found: CharacterCounts, wanted: CharacterCounts): boolean =>
  [...wanted].every(([char, count]) => (found.get(char) ?? 0) >= count);

function footerIsMissing(bundle: RenderBundle, pages: ReturnType<typeof splitAtFooter>): boolean {
  if (bundle.overlay) return false;
  return pages.some(({ footer }, i) => {
    const wanted = countCharacters(footerText(bundle.footer, i + 1, pages.length));
    return !holds(countCharacters(textOf(footer)), wanted);
  });
}

/**
 * Which pages show a table row, found by the row's identifier. One that the page also quotes
 * outside its table says nothing about where the rows are, so it is not used.
 */
function pagesWithRows(bundle: RenderBundle, pages: ReturnType<typeof splitAtFooter>): boolean[] {
  const [before, ...tables] = bundle.indexHtml.split('<tbody>');
  const after = tables.map((rest) => rest.slice(rest.indexOf('</tbody>')));
  const outside = compact(pageText([before, ...after].join('')));
  const keys = bundle.tableRowKeys.map(compact).filter((key) => !outside.includes(key));
  return pages.map(({ body }) => {
    const text = compact(body.map((run) => run.text).join(''));
    return keys.some((key) => text.includes(key));
  });
}

export interface BodyText {
  /** The characters of the content, with each repeated text counted once. */
  readonly characters: CharacterCounts;
  /** A footer or table header that a page should show and does not. */
  readonly missing: readonly ContentDefect[];
}

export function readBody(bundle: RenderBundle, content: PdfContent): BodyText {
  const pages = splitAtFooter(bundle, content);
  const characters = countCharacters(pages.map(({ body }) => textOf(body)).join(' '));
  const lines = pages.map(({ body }) => linesOf(body));
  const rows = pagesWithRows(bundle, pages);
  const missing: ContentDefect[] = [];
  if (footerIsMissing(bundle, pages)) missing.push({ kind: 'text_lost', field: 'footer' });
  for (const header of tableHeaderTexts(bundle.indexHtml).map(countCharacters)) {
    const copies = lines.map((page) => copiesOf(header, page));
    if (rows.some((hasRows, i) => hasRows && copies[i] === 0)) {
      missing.push({ kind: 'text_lost', field: 'tableHeader' });
    }
    const surplus = Math.max(copies.reduce((sum, count) => sum + count, 0) - 1, 0);
    for (const [char, count] of header) {
      characters.set(char, (characters.get(char) ?? 0) - count * surplus);
    }
  }
  return { characters, missing };
}
