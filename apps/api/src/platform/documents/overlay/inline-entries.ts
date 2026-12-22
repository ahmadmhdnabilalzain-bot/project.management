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

const listOf = (item: string) => String.raw`\[${S}*(?:${item}${S}*)*\]`;
const oneOrList = (item: string) => `(?:${item}|${listOf(item)})`;

const FILTERS = [
  'ASCIIHexDecode|AHx|ASCII85Decode|A85|LZWDecode|LZW|FlateDecode|Fl',
  'RunLengthDecode|RL|CCITTFaxDecode|CCF|DCTDecode|DCT',
].join('|');
const PARAMETERS = String.raw`(?:null|<<${S}*(?:${NAME}${S}+(?:\d+|true|false|-\d+)${S}*)*>>)`;
const INDEXED = String.raw`\[${S}*\/(?:I|Indexed)${S}*${NAME}${S}*\d+${S}*(?:${HEX_STRING}|${LITERAL_STRING})${S}*\]`;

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
  { names: ['/D', '/Decode'], value: listOf(NUMBER) },
  { names: ['/F', '/Filter'], value: oneOrList(String.raw`\/(?:${FILTERS})(?![A-Za-z0-9_.+-])`) },
  { names: ['/DP', '/DecodeParms'], value: oneOrList(PARAMETERS) },
  { names: ['/Intent'], value: NAME },
];

const RULES = new Map(
  KEYS.flatMap(({ names, value }) =>
    names.map((name) => [name, new RegExp(`^${value}$`)] as const),
  ),
);

export function assertPlainEntries(entries: Entries): void {
  for (const [key, value] of entries) {
    if (RULES.get(key)?.test(value) !== true) throw unsafe();
  }
  // By both names at once: viewers differ on which wins.
  for (const { names } of KEYS) {
    if (names.filter((name) => entries.has(name)).length > 1) throw unsafe();
  }
}
