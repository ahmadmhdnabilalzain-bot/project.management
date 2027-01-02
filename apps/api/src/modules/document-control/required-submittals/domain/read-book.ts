/**
 * What a specification book asks to be submitted, read from its words
 * (docs/design/specified-against-submitted.md section 11.2). The words come out of a file without
 * line breaks, so everything here is found by the numbering of the book. It proposes; it never
 * decides. Every pattern is bounded, because the text comes from an uploaded file.
 */
import { createHash } from 'node:crypto';
import type { RequiredSubmittalKind } from '@pm/contracts';

export const MOST_LINES = 500;
const TITLE_CHARS = 200;
const EXCERPT_CHARS = 1_000;

export interface BookPage {
  readonly pageNo: number;
  readonly text: string;
}

export interface BookLine {
  /** The same for the same words of the same clause, wherever they are paged. */
  readonly key: string;
  readonly sectionNo: string;
  /** Article and item, as `1.2 B`. */
  readonly clause: string;
  /** `null` where the words do not say. */
  readonly kind: RequiredSubmittalKind | null;
  readonly title: string;
  readonly excerpt: string;
  readonly pageNo: number;
}

export interface BookReading {
  readonly lines: readonly BookLine[];
  /** There were more lines than a reading gives. */
  readonly truncated: boolean;
}

const SECTION = /(?<![A-Za-z])SECTION {1,3}(\d{2} ?\d{2} ?\d{2}(?:\.\d{1,2})?|\d{5})(?!\d)/g;
const ARTICLE =
  /(?<![\d.])(\d{1,2}\.\d{1,2}) {1,3}(?:[A-Z][A-Z/&,'-]{0,20} ){0,4}SUBMITTALS?(?![A-Za-z])/g;
/** Where an article ends: the next numbered heading in capitals, a part, or the section itself. */
const END =
  /(?<![\d.])\d{1,2}\.\d{1,2} {1,3}[A-Z]{3}|(?<![A-Za-z])(?:PART {1,3}\d|END OF SECTION)/g;

const KINDS: readonly [RegExp, RequiredSubmittalKind][] = [
  [/\bshop drawings?\b/i, 'shop_drawing'],
  [/\bsamples?\b/i, 'material_sample'],
  [/\bmethod statements?\b/i, 'method_statement'],
  [/\brisk assessments?\b/i, 'rams'],
  [/\b(?:product data|data sheets?|manufacturer)/i, 'mas'],
];

/** The item's own name: what stands before the colon, or its first sentence. */
function titleOf(item: string): string {
  const colon = item.indexOf(':');
  const stop = item.indexOf('. ');
  const end = colon > 0 && colon < TITLE_CHARS ? colon : stop > 0 ? stop : item.length;
  return item.slice(0, Math.min(end, TITLE_CHARS)).replace(/\.$/, '').trim();
}

/** Where each item of an article starts, taking the letters in order. */
function itemsOf(article: string): { letter: string; from: number; to: number }[] {
  const starts: { letter: string; mark: number; from: number }[] = [];
  const marks = /(?<![A-Za-z0-9.])([A-Z])\. {1,3}/g;
  for (const match of article.matchAll(marks)) {
    const expected = String.fromCharCode('A'.charCodeAt(0) + starts.length);
    if (match[1] !== expected) continue;
    starts.push({ letter: expected, mark: match.index, from: match.index + match[0].length });
  }
  return starts.map(({ letter, from }, index) => ({
    letter,
    from,
    to: starts[index + 1]?.mark ?? article.length,
  }));
}

function lineOf(
  sectionNo: string,
  clause: string,
  item: string,
  pageNo: number,
): BookLine | undefined {
  const title = titleOf(item);
  if (title === '') return undefined;
  const excerpt = item.slice(0, EXCERPT_CHARS).toWellFormed();
  const key = createHash('sha256')
    .update(JSON.stringify([sectionNo, clause, item]))
    .digest('hex');
  const kind = KINDS.find(([words]) => words.test(title))?.[1] ?? null;
  return { key, sectionNo, clause, kind, title: title.toWellFormed(), excerpt, pageNo };
}

/** The book as one run of words, and the page on which each place of it stands. */
function joined(pages: readonly BookPage[]) {
  const starts: { at: number; pageNo: number }[] = [];
  const texts: string[] = [];
  let at = 0;
  for (const page of pages) {
    starts.push({ at, pageNo: page.pageNo });
    texts.push(page.text);
    at += page.text.length + 1;
  }
  const pageAt = (place: number): number => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle]?.at ?? 0) <= place) low = middle;
      else high = middle - 1;
    }
    return starts[low]?.pageNo ?? 1;
  };
  return { text: texts.join(' '), pageAt };
}

export function readBook(pages: readonly BookPage[]): BookReading {
  const { text, pageAt } = joined(pages);
  const sections = [...text.matchAll(SECTION)];
  const ends = [...text.matchAll(END)].map((match) => match.index);
  const found = new Map<string, BookLine>();
  let section = 0;
  let end = 0;
  const articles = [...text.matchAll(ARTICLE)];
  for (const [position, article] of articles.entries()) {
    while ((sections[section]?.index ?? Infinity) < article.index) section += 1;
    const sectionNo = sections[section - 1]?.[1];
    if (sectionNo === undefined) continue;
    const from = article.index + article[0].length;
    while ((ends[end] ?? Infinity) < from) end += 1;
    // No article reaches into the next, so no word of the book is read twice.
    const to = Math.min(
      ends[end] ?? text.length,
      sections[section]?.index ?? text.length,
      articles[position + 1]?.index ?? text.length,
    );
    const body = text.slice(from, to);
    for (const item of itemsOf(body)) {
      const words = body.slice(item.from, item.to).trim();
      const clause = `${article[1] ?? ''} ${item.letter}`;
      const line = lineOf(sectionNo, clause, words, pageAt(from + item.from));
      if (line === undefined || found.has(line.key)) continue;
      if (found.size === MOST_LINES) return { lines: [...found.values()], truncated: true };
      found.set(line.key, line);
    }
  }
  return { lines: [...found.values()], truncated: false };
}
