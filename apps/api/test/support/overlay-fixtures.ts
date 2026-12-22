/** Small PDFs for the overlay tests, and where a reader sees their text. */
import { degrees, PDFDocument, PDFName, PDFNumber, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface SourcePage {
  readonly size: [number, number];
  readonly rotate?: number;
  readonly crop?: [number, number, number, number];
  readonly userUnit?: number;
}

export async function sourcePdf(pages: readonly SourcePage[]): Promise<PDFDocument> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  pages.forEach(({ size, rotate, crop, userUnit }, index) => {
    const page = document.addPage(size);
    // Inside what is shown, also when the crop box starts off the sheet.
    const [x, y] = [Math.max(crop?.[0] ?? 0, 0), Math.max(crop?.[1] ?? 0, 0)];
    page.drawText(`SOURCE${String(index + 1)}`, { x: x + 40, y: y + 40, size: 12, font });
    if (rotate !== undefined) page.setRotation(degrees(rotate));
    if (crop !== undefined) page.setCropBox(...crop);
    if (userUnit !== undefined) {
      page.node.set(PDFName.of('UserUnit'), PDFNumber.of(userUnit));
    }
  });
  return document;
}

/** A marker whose baseline starts at these fractions of the page, from its top left. */
export interface Marker {
  readonly text: string;
  readonly across: number;
  readonly down: number;
}

export async function overlayPdf(
  frames: readonly { width: number; height: number }[],
  markers: readonly Marker[],
): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const { width, height } of frames) {
    const page = document.addPage([width, height]);
    for (const { text, across, down } of markers) {
      page.drawText(text, { x: across * width, y: (1 - down) * height, size: 10, font });
    }
  }
  return document.save();
}

export interface SeenText extends Marker {
  readonly page: number;
  /** Degrees clockwise from upright, as the reader sees it. */
  readonly turn: number;
}

interface Viewport {
  readonly width: number;
  readonly height: number;
  convertToViewportPoint(x: number, y: number): number[];
}

/** Where the baseline of a run starts and which way it runs, on the page as displayed. */
function placeOf(transform: readonly number[], viewport: Viewport) {
  const [a = 0, b = 0, , , e = 0, f = 0] = transform;
  const [left = 0, top = 0] = viewport.convertToViewportPoint(e, f);
  const [alongX = 0, alongY = 0] = viewport.convertToViewportPoint(e + a, f + b);
  const turn = Math.round((Math.atan2(alongY - top, alongX - left) * 180) / Math.PI);
  return { across: left / viewport.width, down: top / viewport.height, turn };
}

/** Every text run as a viewer places it: after rotation and crop, by a second PDF library. */
export async function seenText(pdf: Uint8Array): Promise<SeenText[]> {
  const task = getDocument({ data: Uint8Array.from(pdf), verbosity: VerbosityLevel.ERRORS });
  const document = await task.promise;
  try {
    const seen: SeenText[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      for (const item of (await page.getTextContent()).items) {
        if (!('str' in item) || item.str.trim() === '') continue;
        seen.push({ page: number, text: item.str, ...placeOf(item.transform, viewport) });
      }
    }
    return seen;
  } finally {
    await task.destroy();
  }
}
