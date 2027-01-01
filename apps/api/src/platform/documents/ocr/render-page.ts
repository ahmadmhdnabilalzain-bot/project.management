/**
 * One page of a PDF as a picture. Runs only inside the renderer process (`render-child.ts`).
 * The official PDF library draws it; `unpdf`'s build, which reads the text, cannot.
 */
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, sep } from 'node:path';
import {
  type Canvas,
  createCanvas,
  DOMMatrix,
  ImageData,
  loadImage,
  Path2D,
} from '@napi-rs/canvas';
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

const startsWith = (source: Uint8Array, at: number, bytes: string): boolean =>
  Array.from(bytes).every((byte, index) => source[at + index] === byte.charCodeAt(0));

/** A photograph or a scan saved as a picture, by its first bytes: PNG, JPEG or WebP. */
const isPicture = (source: Uint8Array): boolean =>
  startsWith(source, 0, '\x89PNG') ||
  startsWith(source, 0, '\xff\xd8\xff') ||
  (startsWith(source, 0, 'RIFF') && startsWith(source, 8, 'WEBP'));

/** A picture is its own page: redrawn as a PNG, no larger than a page would be. */
async function renderPicture({ source, target, maxPixels }: RenderRequest) {
  const picture = await loadImage(Buffer.from(source));
  const scale = Math.min(1, Math.sqrt(maxPixels / (picture.width * picture.height)));
  const width = Math.max(1, Math.floor(picture.width * scale));
  const height = Math.max(1, Math.floor(picture.height * scale));
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  // A transparent picture would otherwise be read as black on black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(picture, 0, 0, width, height);
  await writeFile(target, canvas.toBuffer('image/png'), { flag: 'wx' });
}

export async function renderPage(request: RenderRequest) {
  if (isPicture(request.source)) return renderPicture(request);
  const { source, pageNo, target, ...limits } = request;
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
