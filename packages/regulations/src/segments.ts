/** How an entry is cut into the pieces that may be quoted. */
import { latinDigits } from './quantities.js';

const ABBREVIATION = /\b(?:arts?|cl|no|nos|vs|pp?|e\.g|i\.e|approx|incl|excl|min|max|ch|para)\.$/i;
const LIST_MARKER = /^\s*(?:[-*]|\d+\.)\s+/;

/** The words of a line without its markup, mark tags and source links. */
export function plain(text: string): string {
  return latinDigits(text)
    .replace(/\(\s*\[source[^\]]*\]\([^\s]*\)\s*\)/g, ' ')
    .replace(/\[source[^\]]*\]\([^\s]*\)/g, ' ')
    .replace(/\[[VSU]\]/g, ' ')
    .replace(/\*\*|`/g, '')
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(LIST_MARKER, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** Lines that belong together: a table, and a list under its caption or parent. */
function blocksOf(statement: string): string[] {
  const blocks: { text: string; indent: number; kind: 'table' | 'caption' | 'line' }[] = [];
  for (const line of statement.split('\n')) {
    if (line.trim() === '') continue;
    const table = line.trimStart().startsWith('|');
    const last = blocks.at(-1);
    const joins =
      last &&
      (table
        ? last.kind !== 'line'
        : indentOf(line) > last.indent ||
          (last.kind === 'caption' && LIST_MARKER.test(line) && indentOf(line) >= last.indent));
    // A caption that is itself a list item takes only what is indented under it.
    const sibling = last && LIST_MARKER.test(last.text) && indentOf(line) <= last.indent;
    if (last && joins && !(sibling && !table)) {
      last.text += `\n${line}`;
      continue;
    }
    const caption = plain(line).endsWith(':');
    blocks.push({
      text: line,
      indent: indentOf(line),
      kind: table ? 'table' : caption ? 'caption' : 'line',
    });
  }
  return blocks.map((block) => block.text);
}

function sentencesOf(text: string): string[] {
  const parts = text.split(/(?<=[.!?؟])\s+(?=[\p{Lu}\p{Lo}\d≥≤(“"])/u);
  return parts.reduce<string[]>((sentences, part) => {
    const last = sentences.at(-1);
    if (last !== undefined && ABBREVIATION.test(last))
      sentences.push(`${sentences.pop() ?? ''} ${part}`);
    else sentences.push(part);
    return sentences;
  }, []);
}

/** The smallest pieces of an entry that may be quoted. */
export function segmentsOf(statement: string, id: string): string[] {
  const own = new RegExp(`^${id}(?![\\w-])[\\s:·—–-]*`);
  return blocksOf(statement).flatMap((block) => {
    const lines = block.split('\n');
    const text = lines.map(plain).filter(Boolean).join(' ').replace(own, '');
    // A block of several lines is quoted whole: a row without its header says something else.
    return (lines.length > 1 ? [text] : sentencesOf(text)).filter(Boolean);
  });
}
