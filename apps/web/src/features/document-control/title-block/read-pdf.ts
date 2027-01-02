/** The words of the first page of a PDF and their places. A scan has no words. */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { type Word, wordsOfItems } from '@pm/contracts/title-block';
import { MAX_WORDS } from './limits';

const MM_PER_POINT = 25.4 / 72;

export async function readPdf(
  document: PDFDocumentProxy,
  stop?: AbortSignal,
): Promise<{ readonly words: readonly Word[]; readonly paperMm: readonly [number, number] }> {
  const page = await document.getPage(1);
  // As the page is shown, turned as the file asks, with y going down.
  const view = page.getViewport({ scale: 1 });
  const words: Word[] = [];
  // Piece by piece, so that a page of endless text is left as soon as there is enough.
  const pieces = page.streamTextContent().getReader();
  for (;;) {
    stop?.throwIfAborted();
    const { value, done } = (await pieces.read()) as ReadableStreamReadResult<TextPiece>;
    if (done) break;
    words.push(...wordsOfItems(value.items, view, MAX_WORDS - words.length));
    if (words.length >= MAX_WORDS) {
      await pieces.cancel();
      break;
    }
  }
  return { words, paperMm: [view.width * MM_PER_POINT, view.height * MM_PER_POINT] };
}

type TextPiece = Awaited<ReturnType<PDFPageProxy['getTextContent']>>;
