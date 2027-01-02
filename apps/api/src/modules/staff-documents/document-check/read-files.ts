import { EffectFailure } from '../../../platform/events/consumers/effect-failure.js';
import type { Turns } from '../../../platform/process/turns.js';
import { type PageRecognizer, RecogniseError } from '../../../platform/documents/ocr/index.js';
import { readSource } from '../../../platform/documents/jobs/job-source.js';
import { scannedPages } from '../../../platform/documents/jobs/scanned-pages.js';
import {
  DEFAULT_TEXT_LIMITS,
  TextReadError,
  type TextReader,
  textSourceTypeOf,
} from '../../../platform/documents/text/index.js';
import type { ObjectStorage } from '../../../platform/storage/index.js';

/** Scans of one paper, front and back of a card included. */
export const MOST_FILES = 5;
/** What identifies a paper stands on its first pages. */
const SCANNED_PAGES = 3;

export interface FileReaderDependencies {
  readonly reader: TextReader;
  readonly recognise: PageRecognizer;
  /** Shared with everything else that reads uploads: one page takes one turn. */
  readonly turns: Turns;
  readonly storage: Pick<ObjectStorage, 'readBytes'>;
  readonly maxSourceBytes: number;
}

export interface CheckedFile {
  readonly storageKey: string;
  readonly sha256: string;
  readonly contentType: string;
}

/** What was read of one file. */
interface FileText {
  readonly text: string;
  readonly partial: boolean;
}

export interface FileTexts {
  /** How many files there were: a paper without one has nothing to be compared with. */
  readonly files: number;
  /** The words of every file that could be read. Held in memory only, never stored. */
  readonly text: string;
  /** Some file, or some of one, could not be read: a field not found may stand in it. */
  readonly partial: boolean;
}

/** Reads pages as pictures. A picture file is its own first page. */
async function recognised(
  deps: FileReaderDependencies,
  bytes: Uint8Array,
  pageNumbers: readonly number[],
  signal: AbortSignal,
): Promise<FileText> {
  const texts: string[] = [];
  let partial = false;
  for (const pageNo of pageNumbers) {
    try {
      texts.push(await deps.turns(() => deps.recognise(bytes, pageNo, signal)));
    } catch (error) {
      if (!(error instanceof RecogniseError)) throw error;
      // A worker that stopped, or no recognizer yet: the job is tried again.
      if (error.code === 'INTERRUPTED') {
        throw new EffectFailure(error.code, { retryable: true, cause: error });
      }
      partial = true;
    }
  }
  return { text: texts.join('\n'), partial };
}

async function textOfFile(
  deps: FileReaderDependencies,
  file: CheckedFile,
  signal: AbortSignal,
): Promise<FileText> {
  const bytes = await readSource(deps, file, signal);
  if (file.contentType.startsWith('image/')) return recognised(deps, bytes, [1], signal);
  const type = textSourceTypeOf(file.contentType);
  if (type === undefined) return { text: '', partial: true };
  try {
    const read = await deps.reader.read(bytes, { type, signal });
    const text = read.pages.map((page) => page.text).join('\n');
    if (type !== 'pdf') return { text, partial: read.truncated };
    // The same rule as for search, and bounded: the page count is the file's own claim.
    const scanned = scannedPages(read, DEFAULT_TEXT_LIMITS.maxPages);
    const pages = scanned.batches.flat();
    const scans = await recognised(deps, bytes, pages.slice(0, SCANNED_PAGES), signal);
    return {
      text: `${text}\n${scans.text}`,
      partial: read.truncated || scanned.truncated || scans.partial || pages.length > SCANNED_PAGES,
    };
  } catch (error) {
    if (!(error instanceof TextReadError)) throw error;
    if (error.code === 'INTERRUPTED') {
      throw new EffectFailure(error.code, { retryable: true, cause: error });
    }
    return { text: '', partial: true };
  }
}

export async function readFiles(
  deps: FileReaderDependencies,
  files: readonly CheckedFile[],
  signal: AbortSignal,
): Promise<FileTexts> {
  const read: FileText[] = [];
  for (const file of files.slice(0, MOST_FILES)) read.push(await textOfFile(deps, file, signal));
  return {
    files: files.length,
    text: read.map((file) => file.text).join('\n'),
    partial: files.length > MOST_FILES || read.some((file) => file.partial),
  };
}
