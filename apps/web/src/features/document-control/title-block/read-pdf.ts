/** The words of the first page of a PDF and their places. A scan has no words. */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Word } from './find';

const MAX_WORDS = 20_000;
const MM_PER_POINT = 25.4 / 72;

export async function readPdf(
  document: PDFDocumentProxy,
): Promise<{ readonly words: readonly Word[]; readonly paperMm: readonly [number, number] }> {
  const page = await document.getPage(1);
  // As the page is shown, turned as the file asks, with y going down.
  const view = page.getViewport({ scale: 1 });
  const { items } = await page.getTextContent();
  const words: Word[] = [];
  for (const item of items) {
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
    if (words.length === MAX_WORDS) break;
  }
  return { words, paperMm: [view.width * MM_PER_POINT, view.height * MM_PER_POINT] };
}
