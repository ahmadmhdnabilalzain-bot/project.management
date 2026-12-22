/** What two independent renderers paint: pdf.js and Poppler. */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { type Canvas, createCanvas, DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PNG } from 'pngjs';

export interface Picture {
  readonly width: number;
  readonly height: number;
  /** RGBA, row by row from the top. */
  readonly data: Uint8Array | Uint8ClampedArray;
}

/**
 * What pdf.js paints onto. It would bring its own, but cannot see the canvas from where it is
 * installed: the workspace keeps it out of reach of everything else (pnpm-workspace.yaml).
 */
class CanvasFactory {
  create(width: number, height: number) {
    const canvas = createCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  }
  getNoAlphaContext(canvas: Canvas) {
    return canvas.getContext('2d', { alpha: false });
  }
  reset({ canvas }: { canvas: Canvas }, width: number, height: number): void {
    canvas.width = width;
    canvas.height = height;
  }
  destroy({ canvas }: { canvas: Canvas }): void {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** pdf.js looks for these as globals where there is no browser. */
Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });

async function paintWithPdfJs(
  pdf: Uint8Array,
  page: number,
  intent: 'display' | 'print',
): Promise<Picture> {
  const data = Uint8Array.from(pdf);
  const task = getDocument({ data, CanvasFactory, verbosity: VerbosityLevel.ERRORS });
  try {
    const document = await task.promise;
    const sheet = await document.getPage(page);
    const viewport = sheet.getViewport({ scale: 1 });
    const canvas = createCanvas(viewport.width, viewport.height);
    // Layers may be set otherwise for printing than for the screen.
    const optionalContentConfigPromise = document.getOptionalContentConfig({ intent });
    await sheet.render({ canvas, viewport, intent, optionalContentConfigPromise }).promise;
    return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    await task.destroy();
  }
}

const withPdfJs = (pdf: Uint8Array, page: number) => paintWithPdfJs(pdf, page, 'display');
export const printedByPdfJs = (pdf: Uint8Array, page: number) => paintWithPdfJs(pdf, page, 'print');

async function withPoppler(pdf: Uint8Array, page: number): Promise<Picture> {
  const folder = await mkdtemp(join(tmpdir(), 'pm-poppler-'));
  try {
    const source = join(folder, 'page.pdf');
    await writeFile(source, pdf);
    const at = String(page);
    const out = join(folder, 'out');
    // prettier-ignore
    await promisify(execFile)('pdftoppm', ['-png', '-r', '72', '-cropbox', '-singlefile', '-f', at, '-l', at, source, out]);
    return PNG.sync.read(await readFile(`${out}.png`));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export const RENDERERS = { 'pdf.js': withPdfJs, Poppler: withPoppler } as const;

/** The colour at a point of the page as displayed, from its top left, roughly named. */
export function colourAt(
  picture: Picture,
  x: number,
  y: number,
): 'black' | 'red' | 'white' | 'other' {
  const i = (Math.floor(y) * picture.width + Math.floor(x)) * 4;
  const [r = 0, g = 0, b = 0] = picture.data.subarray(i, i + 3);
  if (r > 200 && g > 200 && b > 200) return 'white';
  if (r > 200 && g < 60 && b < 60) return 'red';
  if (r < 60 && g < 60 && b < 60) return 'black';
  return 'other';
}
