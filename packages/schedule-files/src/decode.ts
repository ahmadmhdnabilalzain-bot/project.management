/**
 * The bytes of a file as text. A code page is taken from the caller, from the XML declaration, or
 * told apart from its bytes; when none of these settles it the file is refused, never guessed.
 */
import { ScheduleFileError } from './errors.js';
import { FILE_LIMITS } from './limits.js';
import type { FileWarning } from './model.js';

export const CODE_PAGES = [
  'utf-8',
  'windows-1250',
  'windows-1251',
  'windows-1252',
  'windows-1256',
] as const;
export type CodePage = (typeof CODE_PAGES)[number];

export interface Decoded {
  readonly text: string;
  /** `ascii`: the file holds no character that would show which code page it is written in. */
  readonly codePage: CodePage | 'ascii';
  readonly warnings: FileWarning[];
}

const unknown = (): ScheduleFileError =>
  new ScheduleFileError('FILE_ENCODING_UNKNOWN', 'The code page of the file cannot be told.');

function assertSize(bytes: Uint8Array): void {
  if (bytes.byteLength > FILE_LIMITS.bytes) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'The file is larger than the limit.');
  }
}

/** The first byte that is not ASCII. */
const FIRST_HIGH_BYTE = 0x80;
const isAscii = (bytes: Uint8Array): boolean => bytes.every((byte) => byte < FIRST_HIGH_BYTE);

function strictUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    // A fatal decoder throws a TypeError for bytes that are not UTF-8; anything else is a bug.
    if (!(error instanceof TypeError)) throw error;
    return undefined;
  }
}

function asPage(bytes: Uint8Array, page: CodePage): Decoded {
  const text = page === 'utf-8' ? strictUtf8(bytes) : new TextDecoder(page).decode(bytes);
  if (text === undefined) throw unknown();
  if (isAscii(bytes)) return { text, codePage: page, warnings: [] };
  const warnings: FileWarning[] = page === 'utf-8' ? [] : [{ code: 'NOT_UTF8', ref: page }];
  return { text, codePage: page, warnings };
}

/**
 * Accepts a run of high bytes made only of what windows-1256 uses for Arabic letters, marks and
 * punctuation: matches "\xc7\xe1" (the article), rejects "\xe0\xe9" (two accented Latin letters).
 */
const ARABIC_1256 =
  /^[\x81\x8d\x8e\x90\x9d\x9e\xa1\xab\xba\xbb\xbf\xc1-\xdf\xe1\xe3-\xe6\xec\xed\xf0-\xf3\xf5\xf6\xf8\xfa\xfd\xfe]+$/;
/**
 * The marks and signs both pages write with the same byte (dash, quotes, degree, no-break space):
 * they stand beside Arabic words and beside western ones, so they tell nothing.
 */
const SHARED_MARKS =
  /[\x80\x82\x84-\x87\x89\x8b\x91-\x97\x99\x9b\xa0\xa2-\xa9\xab-\xb9\xbb-\xbe\xd7\xf7]/g;
/**
 * A byte that is a capital with an accent in windows-1252 and a letter in windows-1256, with no
 * letter or digit beside it: matches "Block \xc3", rejects "\xc9tage".
 */
const LONE_LETTER = /(?<![A-Za-z0-9\x80-\xff])[\xc1-\xd6\xd8-\xdf](?![A-Za-z0-9\x80-\xff])/;
/** Letters in a row that no western text has, and any Arabic word longer than two has. */
const WORD = 3;

/**
 * Western text has its accented letters one at a time between plain ones; Arabic words are runs of
 * high bytes. Anything between the two is not told.
 */
function detect(bytes: Uint8Array): CodePage {
  // Each run of high bytes: in "ab\xc7\xe1 c" it matches "\xc7\xe1" and nothing of "ab" or "c".
  const text = Buffer.from(bytes).toString('latin1').replace(SHARED_MARKS, ' ');
  const runs = text.match(/[\x80-\xff]+/g) ?? [];
  if (runs.every((run) => run.length === 1)) {
    if (LONE_LETTER.test(text)) throw unknown();
    return 'windows-1252';
  }
  const arabic =
    runs.some((run) => run.length >= WORD) && runs.every((run) => ARABIC_1256.test(run));
  if (arabic) return 'windows-1256';
  throw unknown();
}

/** An XER states no code page. */
export function decodeXer(bytes: Uint8Array, named?: CodePage): Decoded {
  assertSize(bytes);
  if (named !== undefined) return asPage(bytes, named);
  const text = strictUtf8(bytes);
  if (text === undefined) return asPage(bytes, detect(bytes));
  return { text, codePage: isAscii(bytes) ? 'ascii' : 'utf-8', warnings: [] };
}

/**
 * The encoding an XML declaration names: matches `<?xml version="1.0" encoding="windows-1256"?>`,
 * rejects `<?xml version="1.0"?>`, which names none.
 */
const DECLARATION = /^(?:\xef\xbb\xbf)?<\?xml\s[^>]*?encoding\s*=\s*["']([A-Za-z0-9._-]+)["']/;
const DECLARATION_BYTES = 200;

/** XML is UTF-8 unless its declaration says otherwise. */
export function decodeXml(bytes: Uint8Array): Decoded {
  assertSize(bytes);
  const head = Buffer.from(bytes.subarray(0, DECLARATION_BYTES)).toString('latin1');
  const declared = (DECLARATION.exec(head)?.[1] ?? 'utf-8').toLowerCase();
  // Both are parts of windows-1252.
  const name = ['iso-8859-1', 'us-ascii'].includes(declared) ? 'windows-1252' : declared;
  const page = CODE_PAGES.find((candidate) => candidate === name);
  if (page === undefined) throw unknown();
  return asPage(bytes, page);
}
