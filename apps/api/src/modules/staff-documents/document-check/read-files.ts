import { EffectFailure } from '../../../platform/events/consumers/effect-failure.js';
import type { Turns } from '../../../platform/process/turns.js';
import { type PageRecognizer, RecogniseError } from '../../../platform/documents/ocr/index.js';
import { readSource } from '../../../platform/documents/jobs/job-source.js';
import {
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

const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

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
    // The reader lists only the pages that hold text, so a scanned page is one that is missing.
    const typed = new Set(read.pages.filter((page) => hasWords(page.text)).map((p) => p.pageNo));
    const scanned = Array.from({ length: read.pageCount }, (_, index) => index + 1).filter(
      (pageNo) => !typed.has(pageNo),
    );
    const scans = await recognised(deps, bytes, scanned.slice(0, SCANNED_PAGES), signal);
    return {
      text: `${text}\n${scans.text}`,
      partial: read.truncated || scans.partial || scanned.length > SCANNED_PAGES,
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
