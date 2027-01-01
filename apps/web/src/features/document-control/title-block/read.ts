/**
 * What the title block of the chosen files says (docs/design/title-block-reading.md). The DXF is
 * read first and the PDF fills what it lacks; where the two disagree, neither is taken.
 */
import { logger } from '../../../observability/logger';
import { FIELDS, paperName, type Field, type Found } from '@pm/contracts/title-block';
import { inWorker } from './in-worker';
import type { ReadJob, Reading } from './job';
import { MAX_DXF_BYTES, MAX_PDF_BYTES, PDF_MS, READ_MS } from './limits';
import { readPdf } from './read-pdf';
import ReaderWorker from './reader.worker?worker';

export type Source = 'dxf' | 'pdf';

export interface TitleBlock {
  readonly values: Found;
  /** The kinds of file that gave at least one value. */
  readonly from: readonly Source[];
  readonly paper?: string;
}

interface Read extends Reading {
  readonly source: Source;
}

const find = (job: ReadJob) => inWorker(() => new ReaderWorker(), job, READ_MS);

async function readFile(file: File): Promise<Read | undefined> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.dxf') && file.size <= MAX_DXF_BYTES) {
    return { source: 'dxf', ...(await find({ kind: 'dxf', file })) };
  }
  if (name.endsWith('.pdf') && file.size <= MAX_PDF_BYTES) {
    const { openChosenPdf } = await import('../sheet-renderer');
    const data = new Uint8Array(await file.arrayBuffer());
    const stop = AbortSignal.timeout(PDF_MS);
    const { document, close } = await openChosenPdf(data, stop);
    try {
      // The page and its text are under the same time as the opening.
      const sheet = await untilStopped(readPdf(document, stop), stop);
      return { source: 'pdf', ...(await find({ kind: 'words', ...sheet })) };
    } finally {
      close();
    }
  }
  return undefined;
}

/** The work, or a failure as soon as the time for it is up, whatever the work does. */
export function untilStopped<T>(work: Promise<T>, stop: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const giveUp = () => {
      reject(new Error('Reading the file took too long.'));
    };
    if (stop.aborted) giveUp();
    stop.addEventListener('abort', giveUp, { once: true });
    work.then(resolve, reject);
  });
}

/** `null`: nothing was found, which is how a scan, a broken file and a bare sheet end alike. */
export function combine(reads: readonly Read[]): TitleBlock | null {
  const values: Partial<Record<Field, string>> = {};
  const from = new Set<Source>();
  for (const field of FIELDS) {
    const given = reads.flatMap(({ source, values: of }) =>
      of[field] === undefined ? [] : [{ source, value: of[field] }],
    );
    const [first] = given;
    if (first && given.every(({ value }) => value === first.value)) {
      values[field] = first.value;
      from.add(first.source);
    }
  }
  if (from.size === 0) return null;
  const paperMm = reads.find((read) => read.paperMm)?.paperMm;
  return { values, from: [...from], ...(paperMm ? { paper: paperName(...paperMm) } : {}) };
}

export async function readTitleBlock(files: readonly File[]): Promise<TitleBlock | null> {
  const reads: Read[] = [];
  for (const file of files) {
    try {
      const read = await readFile(file);
      if (read) reads.push(read);
    } catch (error) {
      // The file is still uploaded and checked by the server; only the offer is missing.
      logger.warn('The title block of a chosen file could not be read.', {
        errorName: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
  return combine(reads);
}
