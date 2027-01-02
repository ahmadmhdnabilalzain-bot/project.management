/**
 * Company stamps placed by hand, drawn onto the sheet where they were put: the picture, then the
 * company's words and the date under it, all inside the box that was checked to be empty.
 */
import { type PDFDocument, type PDFFont, type PDFImage, type PDFPage } from '@cantoo/pdf-lib';
import type { Box, Size } from './placement.js';
import { visualRuns } from './text-runs.js';

export interface SheetStamp {
  /** From 1. */
  readonly page: number;
  /** Fractions of the sheet as the reader sees it, from its top left corner. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly image: Uint8Array;
  /** Names the picture: stamps with the same one share it in the file. */
  readonly imageKey: string;
  readonly lines: readonly string[];
}

export interface StampFonts {
  readonly latin: PDFFont;
  readonly arabic: PDFFont;
}

export interface ReadyStamp {
  readonly lines: readonly string[];
  readonly image: PDFImage;
  readonly place: Box;
}

const TEXT_SIZE = 7;
const LINE_HEIGHT = 8.5;
const PADDING = 2;

/** Each picture goes into the file once, however many pages and places show it. */
export function stampEmbedder(document: PDFDocument, stamps: readonly SheetStamp[]) {
  const pictures = new Map<string, Promise<PDFImage>>();
  const picture = ({ imageKey, image }: SheetStamp): Promise<PDFImage> => {
    const known = pictures.get(imageKey) ?? document.embedPng(image);
    pictures.set(imageKey, known);
    return known;
  };
  /** The stamps of one page in the sheet's coordinates, from its bottom left corner. */
  return (page: number, shown: Size): Promise<ReadyStamp[]> =>
    Promise.all(
      stamps
        .filter((stamp) => stamp.page === page)
        .map(async (stamp) => ({
          lines: stamp.lines,
          image: await picture(stamp),
          place: {
            x: stamp.x * shown.width,
            y: (1 - stamp.y - stamp.height) * shown.height,
            width: stamp.width * shown.width,
            height: stamp.height * shown.height,
          },
        })),
    );
}

/** One line, centred, made smaller until it fits the width. */
function drawLine(page: PDFPage, line: string, fonts: StampFonts, place: Box, y: number): void {
  const runs = visualRuns(line).map(({ text, arabic }) => {
    const font = arabic ? fonts.arabic : fonts.latin;
    return { text, font, width: font.widthOfTextAtSize(text, TEXT_SIZE) };
  });
  const full = runs.reduce((sum, run) => sum + run.width, 0);
  const scale = Math.min(1, (place.width - 2 * PADDING) / full);
  let across = place.x + (place.width - full * scale) / 2;
  for (const run of runs) {
    page.drawText(run.text, { x: across, y, size: TEXT_SIZE * scale, font: run.font });
    across += run.width * scale;
  }
}

/** `raised` is how far the drawing was moved up by a strip added under it. */
export function drawStamp(
  page: PDFPage,
  { image, lines, place }: ReadyStamp,
  fonts: StampFonts,
  raised: number,
): void {
  const words = lines.length * LINE_HEIGHT + PADDING;
  const room = { width: place.width - 2 * PADDING, height: place.height - words - PADDING };
  const size = image.scaleToFit(room.width, room.height);
  page.drawImage(image, {
    x: place.x + (place.width - size.width) / 2,
    y: place.y + raised + words + (room.height - size.height) / 2,
    ...size,
  });
  lines.forEach((line, index) => {
    const y = place.y + raised + PADDING + (lines.length - 1 - index) * LINE_HEIGHT;
    drawLine(page, line, fonts, place, y);
  });
}
