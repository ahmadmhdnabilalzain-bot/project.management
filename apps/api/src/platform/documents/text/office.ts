/** The text of a Word or Excel file (Office Open XML). Runs only inside the text process. */
import type { DocumentText, PageText, TextLimits } from './protocol.js';
import { plainText } from './plain-text.js';
import { FormatError, unzip } from './zip.js';

export type OfficeType = 'docx' | 'xlsx';

const PARTS: Readonly<Record<OfficeType, RegExp>> = {
  docx: /^word\/(?:document|header\d*|footer\d*|footnotes)\.xml$/u,
  xlsx: /^xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml$/u,
};

/**
 * A run of text, and what ends a word: the end of a paragraph, a cell or a shared string, and a
 * tab or a break inside a Word paragraph.
 */
const TOKEN =
  /<(?:w:)?t(?:\s[^<>]*)?>([^<]*)<\/(?:w:)?t>|<\/(?:w:p|si|c)>|<w:(?:tab|br|cr)(?=[\s/>])[^<>]*>/gu;

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};
const LAST_CODE_POINT = 0x10ffff;

/** The five entities of XML and numbered characters; no entity of the file's own is followed. */
function decoded(text: string): string {
  return text.replaceAll(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/gu, (whole, name: string) => {
    if (!name.startsWith('#')) return NAMED[name] ?? whole;
    const code = name.startsWith('#x')
      ? Number.parseInt(name.slice(2), 16)
      : Number.parseInt(name.slice(1), 10);
    return code <= LAST_CODE_POINT ? String.fromCodePoint(code) : whole;
  });
}

function itemsOf(xml: string) {
  return Array.from(xml.matchAll(TOKEN), ([, text]) => ({
    str: text === undefined ? '' : decoded(text),
    hasEOL: text === undefined,
  }));
}

/** An Office file has no pages of its own: its text is cut into pieces of a page's size. */
export function readOffice(
  source: Uint8Array,
  type: OfficeType,
  { maxPageChars, maxTotalChars, maxUnpackedBytes }: TextLimits,
): DocumentText {
  const parts = unzip(source, (name) => PARTS[type].test(name), maxUnpackedBytes);
  if (parts.length === 0) throw new FormatError('No text part.');
  const text = parts
    .map((part) => plainText(itemsOf(part.toString('utf8'))))
    .filter((part) => part !== '')
    .join(' ');
  const kept = text.slice(0, maxTotalChars);
  const pages: PageText[] = [];
  for (let from = 0; from < kept.length; from += maxPageChars) {
    const piece = kept.slice(from, from + maxPageChars).toWellFormed();
    pages.push({ pageNo: pages.length + 1, text: piece });
  }
  return { pageCount: Math.max(1, pages.length), pages, truncated: kept.length < text.length };
}
