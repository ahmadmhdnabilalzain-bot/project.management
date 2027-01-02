/**
 * The words of each sheet of a PDF, where they stand (design 02, dependency D-9). The file is
 * read in the compositor's process, which bounds its time and memory. Read only: a check never
 * holds the means to change a file.
 */
import { MAX_WORDS, wordsOfItems } from '@pm/contracts/title-block';
import { OverlayError } from '../../../../platform/documents/overlay/errors.js';
import type { SheetTextReader } from '../../../../platform/documents/overlay/sandbox.js';
import type { RawSheet } from '../../../../platform/documents/overlay/sheet-words.js';
import type { Sheet } from './domain/checks.js';

export const SHEET_READER = Symbol('SHEET_READER');

/** Larger or longer files are not read here: they are said to be not checkable. */
export const MAX_CHECKED_BYTES = 25 * 1024 * 1024;
export const MAX_CHECKED_PAGES = 30;

/** What the reader says of a file that is damaged or locked. */
const FILE_FAULTS = ['InvalidPDFException', 'PasswordException'];

/**
 * Why the reader gave no sheets. A check that cannot run never blocks, so every failure of the
 * reader is a fault to report; anything else is ours and is thrown.
 */
function readerFault(error: unknown): string {
  if (!(error instanceof OverlayError)) throw error;
  const cause = error.cause instanceof Error ? error.cause.message : '';
  return FILE_FAULTS.includes(cause) ? cause : error.code;
}

function sheetOf({ width, height, viewport, items }: RawSheet): Sheet {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = viewport;
  const view = {
    height,
    convertToViewportPoint: (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f],
  };
  return { width, height, words: wordsOfItems(items, view, MAX_WORDS) };
}

export interface ReadSheets {
  readonly sheets: readonly Sheet[];
  /** Why there are none, for a file that could not be read. */
  readonly fault: string | null;
  /** What the reader threw, for the log. */
  readonly error?: unknown;
}

/** No sheets for a file that cannot be read or is too long: every text check then stands aside. */
export async function sheetsOf(
  pdf: Uint8Array,
  reader: SheetTextReader,
  signal?: AbortSignal,
): Promise<ReadSheets> {
  try {
    const raw = await reader.sheetWords(pdf, MAX_CHECKED_PAGES, signal);
    // A title block cut off would be reported missing: the file is not checkable instead.
    if (raw.some((sheet) => sheet.truncated)) return { sheets: [], fault: 'TOO_MUCH_TEXT' };
    return { sheets: raw.map(sheetOf), fault: null };
  } catch (error) {
    return { sheets: [], fault: readerFault(error), error };
  }
}
