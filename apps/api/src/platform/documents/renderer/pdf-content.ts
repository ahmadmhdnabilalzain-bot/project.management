/** What a PDF the renderer just produced really holds. Parsed properly: a byte search guesses. */
import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import { rendererUnavailable, tooLarge } from './errors.js';

export interface TextRun {
  /** Height of the baseline above the foot of the page, in points. */
  readonly y: number;
  readonly text: string;
}

export interface PdfContent {
  readonly pageCount: number;
  /** The text runs of each page, in the order they are stored. */
  readonly pages: readonly (readonly TextRun[])[];
  /** PostScript names of the fonts the pages draw with. */
  readonly fonts: readonly string[];
  /** True when a page draws glyph 0, the box a font shows for a character it lacks. */
  readonly drawsMissingGlyph: boolean;
}

export interface ReadLimits {
  /** A longer file is refused before any page of it is read. */
  readonly maxPages: number;
  /** The render's deadline and the caller's cancellation. */
  readonly signal: AbortSignal;
}

export type PdfContentReader = (pdf: Uint8Array, limits: ReadLimits) => Promise<PdfContent>;

type Document = Awaited<ReturnType<typeof getDocumentProxy>>;
type Page = Awaited<ReturnType<Document['getPage']>>;

async function readPage(page: Page, ops: Record<string, number>) {
  const content = await page.getTextContent();
  const { fnArray, argsArray } = await page.getOperatorList();
  const fontIds = new Set<string>();
  let drawsMissingGlyph = false;
  fnArray.forEach((fn, i) => {
    const [first] = (argsArray[i] ?? []) as unknown[];
    if (fn === ops['setFont']) fontIds.add(String(first));
    if (fn === ops['showText']) {
      const glyphs = first as readonly ({ originalCharCode?: number } | number | null)[];
      drawsMissingGlyph ||= glyphs.some(
        (glyph) => typeof glyph === 'object' && glyph?.originalCharCode === 0,
      );
    }
  });
  return {
    runs: content.items.flatMap((item): TextRun[] =>
      'str' in item ? [{ y: Number(item.transform[5]), text: item.str }] : [],
    ),
    fonts: [...fontIds].map((id) => (page.commonObjs.get(id) as { name: string }).name),
    drawsMissingGlyph,
  };
}

export const readPdfContent: PdfContentReader = async (pdf, { maxPages, signal }) => {
  const { OPS } = await getResolvedPDFJS();
  // The parser takes ownership of the buffer it is given, so it gets a copy. Without the
  // extra properties its font objects carry no name.
  const document = await getDocumentProxy(Uint8Array.from(pdf), {
    fontExtraProperties: true,
  }).catch((cause: unknown) => {
    throw rendererUnavailable('The rendered file cannot be read as a PDF', { cause });
  });
  try {
    if (document.numPages > maxPages) {
      throw tooLarge(`Document has ${document.numPages} pages, more than ${maxPages}`);
    }
    const pages = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      signal.throwIfAborted();
      pages.push(await readPage(await document.getPage(number), OPS));
    }
    return {
      pageCount: document.numPages,
      pages: pages.map((page) => page.runs),
      fonts: [...new Set(pages.flatMap((page) => page.fonts))],
      drawsMissingGlyph: pages.some((page) => page.drawsMissingGlyph),
    };
  } finally {
    await document.loadingTask.destroy();
  }
};
