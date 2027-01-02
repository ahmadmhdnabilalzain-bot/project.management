/**
 * The controlled print copy of a drawing (design 02 R-20, `docs/design/cad-and-print.md` §5.2):
 * the canonical copy with who printed it, when, a QR code and a length to check the scale by.
 * The mark goes where nothing is drawn; a sheet with no such place gets a strip below it. Run
 * this only through the compositor (sandbox.ts), which bounds its time and memory.
 */
import {
  type PDFDocument,
  type PDFFont,
  PDFName,
  type PDFPage,
  concatTransformationMatrix,
  degrees,
  popGraphicsState,
  pushGraphicsState,
  rgb,
} from '@cantoo/pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import qrcode from 'qrcode-generator';
import { getDocumentProxy } from 'unpdf';
import { drawnBoxes } from './drawn-boxes.js';
import { drawStamp, type SheetStamp, stampEmbedder } from './draw-stamps.js';
import { emptyBand } from './empty-band.js';
import { OverlayError } from './errors.js';
import { frameOf, load } from './load.js';
import { type Box, placementMatrix, type Size } from './placement.js';
import { visualRuns } from './text-runs.js';

export interface PrintMark {
  /** The first is in bold: what the copy is. The second says when and for whom it was printed. */
  readonly lines: readonly [string, string];
  /** Warnings, in bold above the first line. */
  readonly notices?: readonly string[] | undefined;
  /** Large and pale across the sheet, for a revision that is not to be built from. */
  readonly watermark?: string | undefined;
  readonly qrText: string;
}

export interface PrintFonts {
  readonly regular: Uint8Array;
  readonly bold: Uint8Array;
  readonly arabic: Uint8Array;
  readonly arabicBold: Uint8Array;
}

export interface PrintJob {
  readonly canonical: Uint8Array;
  readonly mark: PrintMark;
  readonly fonts: PrintFonts;
  /** Placed by hand on this file. The mark keeps clear of them. */
  readonly stamps?: readonly SheetStamp[];
}

export interface PrintCopy {
  readonly pdf: Uint8Array;
  /** The first sheet as the reader sees it, in points, without an added strip. */
  readonly sheet: Size;
  /** Pages that had no empty place and grew by a strip. */
  readonly stripPages: number;
}

/** A larger file is not searched for an empty place: it gets the strip. */
const MAX_SEARCHED_BYTES = 8 * 1024 * 1024;
const POINTS_PER_MM = 72 / 25.4;
const CHECK_LENGTH = 100 * POINTS_PER_MM;
const QR_SIDE = 48;
const BLOCK_HEIGHT = 52;
const STRIP = 66;
const NOTICE_HEIGHT = 12;
const GUTTER = 8;
const BLACK = rgb(0, 0, 0);
const WHITE = rgb(1, 1, 1);
const SIZES = [8, 7] as const;

interface Fonts {
  readonly latin: readonly [PDFFont, PDFFont];
  readonly arabic: readonly [PDFFont, PDFFont];
}

async function embed(document: PDFDocument, fonts: PrintFonts): Promise<Fonts> {
  document.registerFontkit(fontkit);
  // Not subset: subsetting loses shaped Arabic forms.
  const [regular, bold, arabic, arabicBold] = await Promise.all(
    [fonts.regular, fonts.bold, fonts.arabic, fonts.arabicBold].map((bytes) =>
      document.embedFont(bytes, { subset: false }),
    ),
  );
  if (!regular || !bold || !arabic || !arabicBold) throw new OverlayError('FAILED');
  return { latin: [bold, regular], arabic: [arabicBold, arabic] };
}

/** The runs of a line with their fonts, and the width of all of them. */
function setLine(line: string, row: 0 | 1, fonts: Fonts) {
  const size = SIZES[row];
  const runs = visualRuns(line).map(({ text, arabic }) => {
    const font = (arabic ? fonts.arabic : fonts.latin)[row];
    return { text, font, width: font.widthOfTextAtSize(text, size) };
  });
  return { runs, size, width: runs.reduce((sum, run) => sum + run.width, 0) };
}

function drawQr(page: PDFPage, text: string, x: number, y: number): void {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  // Two modules of quiet zone on each side, on top of the white under the block.
  const module = QR_SIDE / (count + 4);
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (!code.isDark(row, column)) continue;
      page.drawRectangle({
        x: x + (column + 2) * module,
        y: y + (count + 1 - row) * module,
        width: module,
        height: module,
        color: BLACK,
      });
    }
  }
}

function drawCheck(page: PDFPage, x: number, y: number, font: PDFFont): void {
  const line = (from: [number, number], to: [number, number]) => {
    page.drawLine({
      start: { x: from[0], y: from[1] },
      end: { x: to[0], y: to[1] },
      thickness: 0.5,
      color: BLACK,
    });
  };
  line([x, y + 4], [x + CHECK_LENGTH, y + 4]);
  line([x, y], [x, y + 8]);
  line([x + CHECK_LENGTH, y], [x + CHECK_LENGTH, y + 8]);
  page.drawText('100 mm check', { x: x + CHECK_LENGTH + 5, y: y + 1, size: 6, font });
}

function drawBlock(page: PDFPage, mark: PrintMark, fonts: Fonts, place: Box): void {
  const { x, y, width, height } = place;
  page.drawRectangle({ x, y, width, height, color: WHITE });
  drawQr(page, mark.qrText, x, y + (height - QR_SIDE) / 2);
  const left = x + QR_SIDE + GUTTER;
  const draw = (line: string, row: 0 | 1, up: number) => {
    const { runs, size } = setLine(line, row, fonts);
    let across = left;
    for (const run of runs) {
      page.drawText(run.text, { x: across, y: y + up, size, font: run.font });
      across += run.width;
    }
  };
  draw(mark.lines[0], 0, 38);
  draw(mark.lines[1], 1, 24);
  const notices = mark.notices ?? [];
  notices.forEach((notice, at) => {
    draw(notice, 0, BLOCK_HEIGHT - 2 + (notices.length - 1 - at) * NOTICE_HEIGHT);
  });
  if (width >= QR_SIDE + GUTTER + CHECK_LENGTH + 45) {
    drawCheck(page, left, y + 6, fonts.latin[1]);
  }
}

function drawWatermark(page: PDFPage, text: string, shown: Size, font: PDFFont): void {
  const angle = Math.atan2(shown.height, shown.width);
  const length = Math.hypot(shown.width, shown.height) * 0.7;
  const size = length / font.widthOfTextAtSize(text, 1);
  const half = { along: length / 2, up: size * 0.35 };
  page.drawText(text, {
    x: shown.width / 2 - half.along * Math.cos(angle) + half.up * Math.sin(angle),
    y: shown.height / 2 - half.along * Math.sin(angle) - half.up * Math.cos(angle),
    size,
    font,
    color: rgb(0.8, 0, 0),
    opacity: 0.22,
    rotate: degrees((angle * 180) / Math.PI),
  });
}

/** Makes the sheet longer at its bottom as the reader sees it. The drawing stays where it was. */
function addStrip(page: PDFPage, strip: number): void {
  const { box, rotation } = frameOf(page);
  const { x, y, width, height } = box;
  const grown = {
    0: { x, y: y - strip, width, height: height + strip },
    90: { x, y, width: width + strip, height },
    180: { x, y, width, height: height + strip },
    270: { x: x - strip, y, width: width + strip, height },
  }[rotation];
  page.setMediaBox(grown.x, grown.y, grown.width, grown.height);
  page.setCropBox(grown.x, grown.y, grown.width, grown.height);
  for (const key of ['TrimBox', 'BleedBox', 'ArtBox']) page.node.delete(PDFName.of(key));
}

/** Runs `draw` in the coordinates of the sheet as the reader sees it. */
function onSheet(page: PDFPage, draw: (shown: Size) => void): void {
  const { box, rotation, shown } = frameOf(page);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(...placementMatrix(box, rotation, shown)),
  );
  draw(shown);
  page.pushOperators(popGraphicsState());
}

/** Where each page draws, or `undefined` for a page that counts as drawn all over. */
async function search(canonical: Uint8Array): Promise<(Box[] | undefined)[]> {
  if (canonical.length > MAX_SEARCHED_BYTES) return [];
  // pdf.js takes over the bytes it is given.
  const document = await getDocumentProxy(canonical.slice(), { verbosity: 0 });
  const found: (Box[] | undefined)[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    found.push(await drawnBoxes(await document.getPage(number)));
  }
  return found;
}

export async function printCopy(job: PrintJob): Promise<PrintCopy> {
  const { canonical, mark, fonts, stamps = [] } = job;
  const document = await load(canonical);
  const pages = document.getPages();
  // An annotation would be drawn over the mark, so a copy that has one was not prepared.
  if (pages.some((page) => (page.node.Annots()?.size() ?? 0) > 0)) {
    throw new OverlayError('NOT_CANONICAL');
  }
  const drawn = await search(canonical);
  const embedded = await embed(document, fonts);
  const notices = mark.notices ?? [];
  const text = Math.max(
    ...([0, 1] as const).map((row) => setLine(mark.lines[row], row, embedded).width),
    ...notices.map((notice) => setLine(notice, 0, embedded).width),
    CHECK_LENGTH + 45,
  );
  const extra = notices.length * NOTICE_HEIGHT;
  const block = { width: QR_SIDE + GUTTER + text, height: BLOCK_HEIGHT + extra };
  const stripHeight = STRIP + extra;
  let stripPages = 0;
  const stampsOfPage = stampEmbedder(document, stamps);
  const [first] = pages;
  if (first === undefined) throw new OverlayError('NOT_CANONICAL');
  // Read before any page grows.
  const sheet = frameOf(first).shown;
  for (const [index, page] of pages.entries()) {
    const { shown } = frameOf(page);
    const placed = await stampsOfPage(index + 1, shown);
    const taken = drawn[index]?.concat(placed.map((stamp) => stamp.place));
    let place = taken === undefined ? undefined : emptyBand(shown, block, taken);
    const strip = place === undefined;
    if (strip) {
      addStrip(page, stripHeight);
      stripPages += 1;
      place = {
        x: Math.min(12, Math.max(0, shown.width - block.width)),
        y: (stripHeight - block.height) / 2,
      };
    }
    const at = { ...(place as { x: number; y: number }), ...block };
    onSheet(page, (shown) => {
      // The strip shows what the crop box hid: it is painted over before anything goes on it.
      if (strip)
        page.drawRectangle({ x: 0, y: 0, width: shown.width, height: stripHeight, color: WHITE });
      for (const stamp of placed) {
        const words = { latin: embedded.latin[1], arabic: embedded.arabic[1] };
        drawStamp(page, stamp, words, strip ? stripHeight : 0);
      }
      at.width = Math.min(at.width, shown.width - at.x);
      drawBlock(page, mark, embedded, at);
      if (mark.watermark !== undefined) {
        drawWatermark(page, mark.watermark, shown, embedded.latin[0]);
      }
    });
  }
  return { pdf: await document.save({ updateFieldAppearances: false }), sheet, stripPages };
}
