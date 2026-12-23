/** The work of the reader's worker: a file's words, and what its title block says. */
import { findTitleBlock, type Found, type Word } from './find';
import { MAX_DXF_BYTES } from './limits';
import { readDxf } from './read-dxf';

export type ReadJob =
  | { readonly kind: 'dxf'; readonly file: Blob }
  /** The words of a PDF, which its own library has taken out in its own worker. */
  | {
      readonly kind: 'words';
      readonly words: readonly Word[];
      readonly paperMm: readonly [number, number];
    };

export interface Reading {
  readonly values: Found;
  readonly paperMm?: readonly [number, number] | undefined;
}

export async function runReadJob(job: ReadJob): Promise<Reading> {
  if (job.kind === 'words') {
    return { values: findTitleBlock(job.words), paperMm: job.paperMm };
  }
  if (job.file.size > MAX_DXF_BYTES) return { values: {} };
  const sheet = readDxf(await job.file.text());
  return { values: findTitleBlock(sheet.words), paperMm: sheet.paperMm };
}
