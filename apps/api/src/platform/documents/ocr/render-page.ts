/**
 * One page of a PDF as a picture. Runs only inside the renderer process (`render-child.ts`).
 * The official PDF library draws it; `unpdf`'s build, which reads the text, cannot.
 */
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, sep } from 'node:path';
import { type Canvas, createCanvas, DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas';
import type { RenderRequest } from './protocol.js';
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

export async function renderPage({ source, pageNo, target, ...limits }: RenderRequest) {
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
