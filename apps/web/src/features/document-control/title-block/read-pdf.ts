/** The words of the first page of a PDF and their places. A scan has no words. */
import type { PageViewport, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { Word } from '@pm/contracts/title-block';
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
    addWords(words, value.items, view);
    if (words.length >= MAX_WORDS) {
      await pieces.cancel();
      break;
    }
  }
  return { words, paperMm: [view.width * MM_PER_POINT, view.height * MM_PER_POINT] };
}

type TextPiece = Awaited<ReturnType<PDFPageProxy['getTextContent']>>;

function addWords(words: Word[], items: TextPiece['items'], view: PageViewport): void {
  for (const item of items) {
    if (words.length >= MAX_WORDS) return;
    if (!('str' in item) || item.str.trim() === '') continue;
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = item.transform as number[];
    const [x = 0, y = 0] = view.convertToViewportPoint(e, f) as number[];
    const [ux = 0, uy = 0] = view.convertToViewportPoint(e + a, f + b) as number[];
    const degrees = (Math.atan2(y - uy, ux - x) * 180) / Math.PI;
    words.push({
      text: item.str,
      x,
      y: view.height - y,
      size: Math.hypot(c, d),
      turn: (((Math.round(degrees / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3,
    });
  }
}
