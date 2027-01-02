/**
 * One page of a PDF as a picture. Runs only inside the renderer process (`render-child.ts`).
 * The official PDF library draws it; `unpdf`'s build, which reads the text, cannot.
 */
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, sep } from 'node:path';
import { type Canvas, createCanvas, DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas';
import type { InkAnswer, RenderRequest, SheetBox } from './protocol.js';
import { renderScale } from './render-size.js';

/**
 * The decoders and tables the library loads as it needs them. Without `wasm`, a JBIG2 or
 * JPEG 2000 picture is drawn as a blank page and nothing says so.
 */
function libraryData() {
  const installed = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const folder = (name: string) => `${installed}${sep}${name}${sep}`;
  return {
    wasmUrl: folder('wasm'),
    cMapUrl: folder('cmaps'),
    standardFontDataUrl: folder('standard_fonts'),
    iccUrl: folder('iccs'),
  };
}

interface Held {
  canvas: Canvas;
  context: ReturnType<Canvas['getContext']>;
}

/** The library's own factory cannot find the canvas package from where it is installed. */
class CanvasFactory {
  create(width: number, height: number): Held {
    const canvas = createCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  }
  reset({ canvas }: Held, width: number, height: number): void {
    canvas.width = width;
    canvas.height = height;
  }
  destroy({ canvas }: Held): void {
    canvas.width = 0;
    canvas.height = 0;
  }
  getNoAlphaContext(canvas: Canvas) {
    return canvas.getContext('2d', { alpha: false });
  }
}

/** Darker than this in any channel is something drawn: paper and white fills are left over. */
const PAPER = 250;

async function openDocument(source: Uint8Array) {
  // The library reads these from the global object when it is loaded.
  Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(source),
    ...libraryData(),
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: VerbosityLevel.ERRORS,
    CanvasFactory,
  });
  return task;
}

export async function renderPage({ source, pageNo, target, ...limits }: RenderRequest) {
  const task = await openDocument(source);
  try {
    const page = await (await task.promise).getPage(pageNo);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: renderScale(size, limits) });
    const canvas = createCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
    await page.render({ canvas, viewport }).promise;
    await writeFile(target, canvas.toBuffer('image/png'), { flag: 'wx' });
  } finally {
    await task.destroy();
  }
}

function hasInk(canvas: Canvas, left: number, top: number, width: number, height: number) {
  const { data } = canvas.getContext('2d').getImageData(left, top, width, height);
  for (let at = 0; at < data.length; at += 4) {
    const [red = 0, green = 0, blue = 0, alpha = 0] = data.subarray(at, at + 4);
    if (alpha > 0 && Math.min(red, green, blue) < PAPER) return true;
  }
  return false;
}

/** Whether anything is drawn where the box would stand. The pixels say it, whatever drew them. */
export async function inkIn(
  { source, pageNo, ...limits }: RenderRequest,
  box: SheetBox,
): Promise<InkAnswer> {
  const task = await openDocument(source);
  try {
    const document = await task.promise;
    if (pageNo < 1 || pageNo > document.numPages) return { found: 'outside' };
    const page = await document.getPage(pageNo);
    const { width, height } = page.getViewport({ scale: 1 });
    const left = box.x * width;
    const top = box.y * height;
    if (left < 0 || top < 0 || left + box.width > width || top + box.height > height) {
      return { found: 'outside' };
    }
    const scale = renderScale({ width, height }, limits);
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
    await page.render({ canvas, viewport }).promise;
    // Outwards to whole pixels, and no further than the picture.
    const x0 = Math.floor(left * scale);
    const y0 = Math.floor(top * scale);
    const x1 = Math.min(canvas.width, Math.ceil((left + box.width) * scale));
    const y1 = Math.min(canvas.height, Math.ceil((top + box.height) * scale));
    const marked = hasInk(canvas, x0, y0, x1 - x0, y1 - y0);
    return { found: marked ? 'marked' : 'clear', page: { width, height } };
  } finally {
    await task.destroy();
  }
}
