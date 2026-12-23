/**
 * What the title block of the chosen files says (docs/design/title-block-reading.md). The DXF is
 * read first and the PDF fills what it lacks; where the two disagree, neither is taken.
 */
import { logger } from '../../../observability/logger';
import { FIELDS, findTitleBlock, paperName, type Field, type Found, type Word } from './find';
import { readDxf } from './read-dxf';
import { readPdf } from './read-pdf';

/** Larger files are not read: the title is typed, as before. */
const MAX_DXF_BYTES = 30 * 1024 * 1024;
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const PDF_MS = 20_000;

export type Source = 'dxf' | 'pdf';

export interface TitleBlock {
  readonly values: Found;
  /** The kinds of file that gave at least one value. */
  readonly from: readonly Source[];
  readonly paper?: string;
}

interface Read {
  readonly source: Source;
  readonly words: readonly Word[];
  readonly paperMm?: readonly [number, number] | undefined;
}

async function readFile(file: File): Promise<Read | undefined> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.dxf') && file.size <= MAX_DXF_BYTES) {
    const sheet = readDxf(await file.text());
    return { source: 'dxf', words: sheet.words, paperMm: sheet.paperMm };
  }
  if (name.endsWith('.pdf') && file.size <= MAX_PDF_BYTES) {
    const { openChosenPdf } = await import('../sheet-renderer');
    const data = new Uint8Array(await file.arrayBuffer());
    const { document, close } = await openChosenPdf(data, AbortSignal.timeout(PDF_MS));
    try {
      return { source: 'pdf', ...(await readPdf(document)) };
    } finally {
      close();
    }
  }
  return undefined;
}

/** `null`: nothing was found, which is how a scan, a broken file and a bare sheet end alike. */
export function combine(reads: readonly Read[]): TitleBlock | null {
  const found = reads.map((read) => ({ ...read, values: findTitleBlock(read.words) }));
  const values: Partial<Record<Field, string>> = {};
  const from = new Set<Source>();
  for (const field of FIELDS) {
    const given = found.flatMap(({ source, values: of }) =>
      of[field] === undefined ? [] : [{ source, value: of[field] }],
    );
    const [first] = given;
    if (first && given.every(({ value }) => value === first.value)) {
      values[field] = first.value;
      from.add(first.source);
    }
  }
  if (from.size === 0) return null;
  const paperMm = found.find((read) => read.paperMm)?.paperMm;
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
