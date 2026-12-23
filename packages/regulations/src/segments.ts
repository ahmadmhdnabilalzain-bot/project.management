/** How an entry is cut into the pieces that may be quoted. */
import { latinDigits } from './quantities.js';
import { withoutSourceLinks } from './source-links.js';

const ABBREVIATION =
  /\b(?:arts?|cl|no|nos|vs|pp?|e\.g|i\.e|approx|incl|excl|min|max|ch|para|adm|res|exec|cab|dec|reg|sec|ref|sched)\.$/i;
/** A label such as "Not allowed:" or "Exempt:" governs what follows it on the line. */
const GOVERNING =
  /\b(?:not(?: [a-z]+){1,3}|prohibited|forbidden|banned|exempt|exemptions|excluded|except|exceptions)\**:/i;
const LIST_MARKER = /^\s*(?:[-*]|\d+\.)\s+/;

/** Markup that changes no word: bold, code ticks, heading signs and extra spaces. */
function unmarked(text: string): string {
  return latinDigits(text)
    .replace(/\*\*|`/g, '')
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A claim as it is compared. Nothing that says something is taken out of it. */
export const plainClaim = (text: string): string => unmarked(text).replace(/^[-*]\s+/, '');

/** A line of an entry without its mark tags, source links and list marker. */
export function plain(text: string): string {
  const withoutWrapped = withoutSourceLinks(text, { wrapped: true });
  const withoutTokens = withoutSourceLinks(withoutWrapped, { wrapped: false }).replace(
    /\[[VSU]\]/g,
    ' ',
  );
  return unmarked(withoutTokens).replace(LIST_MARKER, '').trim();
}

/** A line of an entry with its mark tags and source links where they stand. */
const withTokens = (text: string): string => unmarked(text).replace(LIST_MARKER, '').trim();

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
    if (last !== undefined && (ABBREVIATION.test(last) || GOVERNING.test(last)))
      sentences.push(`${sentences.pop() ?? ''} ${part}`);
    else sentences.push(part);
    return sentences;
  }, []);
}

/**
 * The smallest pieces of an entry that may be quoted. With `keepTokens` the mark tags and source
 * links stay where the entry has them, for a quotation that carries them.
 */
export function segmentsOf(
  statement: string,
  id: string,
  { keepTokens = false }: { keepTokens?: boolean } = {},
): string[] {
  const own = new RegExp(`^${id}(?![\\w-])[\\s:·—–-]*`);
  const clean = keepTokens ? withTokens : plain;
  return blocksOf(statement).flatMap((block) => {
    const lines = block.split('\n');
    const text = lines.map(clean).filter(Boolean).join(' ').replace(own, '');
    // A block of several lines is quoted whole: a row without its header says something else.
    return (lines.length > 1 ? [text] : sentencesOf(text)).filter(Boolean);
  });
}
