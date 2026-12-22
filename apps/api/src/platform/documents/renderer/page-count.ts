import { getDocumentProxy } from 'unpdf';

/** Pages of a PDF the renderer just produced. Parsed properly: a byte search would guess. */
export async function countPages(pdf: Uint8Array): Promise<number> {
  // The parser takes ownership of the buffer it is given, so it gets a copy.
  const document = await getDocumentProxy(Uint8Array.from(pdf));
  try {
    return document.numPages;
  } finally {
    await document.loadingTask.destroy();
  }
}
