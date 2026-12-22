/**
 * The entries of an image written into a content stream, accepted only in the forms that every
 * viewer reads alike. The values are copied into the image as written again, so a word that one
 * viewer could take for the start of the data must not pass.
 */
import { type Entries, unsafe } from './syntax.js';

/** White space as PDF has it, which is less than a regular expression's `\s`. */
const S = '[\\0\\t\\n\\f\\r ]';
const NAME = String.raw`\/[A-Za-z0-9_.+-]+`;
const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)`;
const BOOLEAN = '(?:true|false)';
const HEX_STRING = `<(?:[0-9A-Fa-f]|${S})*>`;
const LITERAL_STRING = String.raw`\((?:[^\\()]|\\[\s\S])*\)`;

/**
 * Every pattern here can be matched in one way only, so that a crafted value cannot make the
 * search take long. Items of a list start with a mark of their own; numbers do not, and are set
 * apart by white space.
 */
const listOf = (item: string) => String.raw`\[${S}*(?:${item}${S}*)*\]`;
const NUMBERS = String.raw`\[${S}*(?:${NUMBER}(?:${S}+${NUMBER})*${S}*)?\]`;
const oneOrList = (item: string) => `(?:${item}|${listOf(item)})`;

const FILTERS = [
  'ASCIIHexDecode|AHx|ASCII85Decode|A85|LZWDecode|LZW|FlateDecode|Fl',
  'RunLengthDecode|RL|CCITTFaxDecode|CCF|DCTDecode|DCT',
].join('|');
const PARAMETERS = String.raw`(?:null(?![A-Za-z])|<<${S}*(?:${NAME}${S}+(?:\d+|true|false|-\d+)${S}*)*>>)`;
const INDEXED = String.raw`\[${S}*\/(?:I|Indexed)${S}*${NAME}${S}+\d+${S}*(?:${HEX_STRING}|${LITERAL_STRING})${S}*\]`;

const WHOLE = String.raw`\d{1,7}`;

/** Every key an image may have, by its short and long name, with what may follow it. */
const KEYS: readonly { names: readonly string[]; value: string }[] = [
  { names: ['/W', '/Width'], value: WHOLE },
  { names: ['/H', '/Height'], value: WHOLE },
  { names: ['/BPC', '/BitsPerComponent'], value: WHOLE },
  { names: ['/L', '/Length'], value: WHOLE },
  { names: ['/IM', '/ImageMask'], value: BOOLEAN },
  { names: ['/I', '/Interpolate'], value: BOOLEAN },
  { names: ['/CS', '/ColorSpace'], value: `(?:${NAME}|${INDEXED})` },
  { names: ['/D', '/Decode'], value: NUMBERS },
  { names: ['/F', '/Filter'], value: oneOrList(String.raw`\/(?:${FILTERS})(?![A-Za-z0-9_.+-])`) },
  { names: ['/DP', '/DecodeParms'], value: oneOrList(PARAMETERS) },
  { names: ['/Intent'], value: NAME },
];

const RULES = new Map(
  KEYS.flatMap(({ names, value }) =>
    names.map((name) => [name, new RegExp(`^${value}$`)] as const),
  ),
);

/** The items of a list of filters or of parameters; a value on its own is not a list. */
const listed = (value: string | undefined): string[] | undefined =>
  value?.startsWith('[') === true
    ? (value.slice(1, -1).match(/\/[A-Za-z0-9]+|null|<<[^>]*>>/g) ?? [])
    : undefined;

/**
 * Parameters stand beside their filters: one for one, both listed or neither. Viewers differ on
 * any other shape, and the image as written again would settle it its own way.
 */
function assertParallel(entries: Entries): void {
  const filter = entries.get('/F') ?? entries.get('/Filter');
  const parameters = entries.get('/DP') ?? entries.get('/DecodeParms');
  if (parameters === undefined) return;
  if (filter === undefined || listed(filter)?.length !== listed(parameters)?.length) throw unsafe();
}

/** Past any real value: the longest is a palette of 256 colours written as escaped text. */
const MAX_VALUE_LENGTH = 8192;

export function assertPlainEntries(entries: Entries): void {
  for (const [key, value] of entries) {
    if (value.length > MAX_VALUE_LENGTH || RULES.get(key)?.test(value) !== true) throw unsafe();
  }
  assertParallel(entries);
  // By both names at once: viewers differ on which wins.
  for (const { names } of KEYS) {
    if (names.filter((name) => entries.has(name)).length > 1) throw unsafe();
  }
}
