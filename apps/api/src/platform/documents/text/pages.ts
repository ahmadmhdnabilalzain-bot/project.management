/** The text layer of a PDF, page by page. Runs only inside the text process (`text-child.ts`). */
import { getResolvedPDFJS } from 'unpdf';
import { plainText } from './plain-text.js';
import type { DocumentText, PageText, TextLimits } from './protocol.js';

export async function readPages(
  source: Uint8Array,
  { maxPages, maxPageChars, maxTotalChars }: TextLimits,
): Promise<DocumentText> {
  const { getDocument, VerbosityLevel } = await getResolvedPDFJS();
  const task = getDocument({
    // A copy as a plain array: the library refuses a Node Buffer, which is what storage gives.
    data: new Uint8Array(source),
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: VerbosityLevel.ERRORS,
  });
  try {
    const document = await task.promise;
    const pages: PageText[] = [];
    let truncated = document.numPages > maxPages;
    let left = maxTotalChars;
    const last = Math.min(document.numPages, maxPages);
    for (let pageNo = 1; pageNo <= last; pageNo += 1) {
      if (left <= 0) {
        truncated = true;
        break;
      }
      const page = await document.getPage(pageNo);
      const { items } = await page.getTextContent();
      // Marked-content entries carry no text.
      const text = plainText(items.flatMap((item) => ('str' in item ? [item] : [])));
      const kept = text.slice(0, Math.min(maxPageChars, left)).toWellFormed();
      truncated ||= kept.length < text.length;
      left -= kept.length;
      if (kept !== '') pages.push({ pageNo, text: kept });
      page.cleanup();
    }
    return { pageCount: document.numPages, pages, truncated };
  } finally {
    await task.destroy();
  }
}
