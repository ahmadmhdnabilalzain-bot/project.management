import { getDocumentProxy } from 'unpdf';
import { rendererUnavailable } from './errors.js';

/** Pages of a PDF the renderer just produced. Parsed properly: a byte search would guess. */
export async function countPages(pdf: Uint8Array): Promise<number> {
  // The parser takes ownership of the buffer it is given, so it gets a copy.
  const document = await getDocumentProxy(Uint8Array.from(pdf)).catch((cause: unknown) => {
    throw rendererUnavailable('The rendered file cannot be read as a PDF', { cause });
  });
  try {
    return document.numPages;
  } finally {
    await document.loadingTask.destroy();
  }
}
