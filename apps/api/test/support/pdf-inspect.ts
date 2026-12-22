/** Reads what is really inside a PDF: text, the fonts and where the text sits on the page. */
import { getDocument, OPS, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface PdfFont {
  readonly name: string;
  readonly isEmbedded: boolean;
}

export interface PdfText {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

export interface PdfPage {
  readonly width: number;
  /** Text runs exactly as stored: presentation forms are kept, nothing is normalised. */
  readonly items: readonly PdfText[];
  readonly fonts: readonly PdfFont[];
}

export async function inspectPdf(pdf: Uint8Array): Promise<PdfPage[]> {
  const task = getDocument({
    data: Uint8Array.from(pdf),
    // Without this the font objects carry no name.
    fontExtraProperties: true,
    verbosity: VerbosityLevel.ERRORS,
  });
  const document = await task.promise;
  try {
    const pages: PdfPage[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent({ disableNormalization: true });
      const operators = await page.getOperatorList();
      const fontIds = new Set(
        operators.fnArray.flatMap((fn, i) =>
          fn === OPS.setFont ? [String((operators.argsArray[i] as unknown[])[0])] : [],
        ),
      );
      pages.push({
        width: page.getViewport({ scale: 1 }).width,
        items: content.items.flatMap((item) =>
          'str' in item
            ? [
                {
                  text: item.str,
                  x: Number(item.transform[4]),
                  y: Number(item.transform[5]),
                  width: item.width,
                },
              ]
            : [],
        ),
        fonts: [...fontIds].map((id) => {
          const font = page.commonObjs.get(id) as { name: string; missingFile?: boolean };
          return { name: font.name, isEmbedded: font.missingFile !== true };
        }),
      });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

/**
 * The page's lines as a reader of a right-to-left page meets them: top to bottom, each line
 * from the right. NFKC turns the stored contextual glyph forms back into Arabic letters.
 */
export function rightToLeftLines(page: PdfPage): string[] {
  const lines = new Map<number, PdfText[]>();
  for (const item of page.items) {
    const key = Math.round(item.y);
    lines.set(key, [...(lines.get(key) ?? []), item]);
  }
  return [...lines.entries()]
    .sort(([a], [b]) => b - a)
    .map(([, items]) =>
      items
        .sort((a, b) => b.x - a.x)
        .map((item) => item.text)
        .join('')
        .normalize('NFKC'),
    );
}
