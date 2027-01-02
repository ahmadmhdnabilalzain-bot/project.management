import {
  getDocument,
  PDFDataRangeTransport,
  PDFWorker,
  version,
  type PageViewport,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist';
import SheetWorker from './sheet.worker?worker';
import type { SheetProblem } from './sheet-dropped';
import { MAX_IMAGE_PIXELS, pageScale, regionRatio, type Region, type Size } from './sheet-geometry';
import { createSheetSource, type SheetPart, type SheetSource } from './sheet-source';
import { watchWarnings } from './sheet-warnings';

/** The first read, and the size of the later ones. */
export const SHEET_CHUNK = 65_536;
/** A first read that has not answered by then is not going to. */
export const FIRST_READ_MS = 30_000;

/** Served by the `pm-pdfjs-assets` Vite plugin. */
const assets = (folder: string): string =>
  new URL(`/assets/pdfjs-${version}/${folder}/`, window.location.origin).href;

/** What a page was drawn as: its size on screen, and whether it is as sharp as the screen. */
export interface DrawnPage extends Size {
  readonly isSharp: boolean;
  /** The page's own size, in points: what a thing of a printed size is measured against. */
  readonly natural: Size;
}

export interface SheetRender<Result> {
  /** Undefined when cancelled before anything was drawn. */
  readonly done: Promise<Result | undefined>;
  cancel(): void;
}

export interface Sheet {
  readonly pageCount: number;
  /** Draws a whole page `cssWidth` wide, as sharp as the memory budget allows. */
  render(page: number, canvas: HTMLCanvasElement, cssWidth: number): SheetRender<DrawnPage>;
  /** Draws one rectangle of that page at the screen's resolution. */
  renderRegion(
    page: number,
    canvas: HTMLCanvasElement,
    cssWidth: number,
    region: Region,
  ): SheetRender<Region>;
  destroy(): void;
}

export interface SheetHooks {
  /** The library warned: something in this file may not be on the screen. */
  readonly onProblem: (problem: SheetProblem) => void;
  /** Aborted when nobody waits for the sheet any more. */
  readonly signal: AbortSignal;
  /** A new signed link for the same file. */
  readonly renewUrl: () => Promise<string>;
  /** A later read failed: the sheet cannot be drawn any further. */
  readonly onFailure: (error: unknown) => void;
}

/** A transport that reads through our own source, so that an expired link can be renewed. */
function loadingTask(
  source: SheetSource,
  first: SheetPart,
  worker: PDFWorker,
  fail: (error: unknown) => void,
) {
  const shared = {
    worker,
    maxImageSize: MAX_IMAGE_PIXELS,
    cMapUrl: assets('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assets('standard_fonts'),
    wasmUrl: assets('wasm'),
    iccUrl: assets('iccs'),
    // The same substitute fonts on every machine, not whatever is installed.
    useSystemFonts: false,
  };
  // The library takes its bytes away from whoever hands them over, so it gets a copy.
  const bytes = first.data.slice();
  if (first.data.length >= first.total) return getDocument({ ...shared, data: bytes });

  const abort = new AbortController();
  const transport = new (class extends PDFDataRangeTransport {
    override requestDataRange(begin: number, end: number): void {
      source.read(begin, end, abort.signal).then(
        (part) => {
          this.onDataRange(begin, part.data);
        },
        (error: unknown) => {
          if (!abort.signal.aborted) fail(error);
        },
      );
    }
    override abort(): void {
      abort.abort();
    }
  })(first.total, bytes);
  return getDocument({
    ...shared,
    range: transport,
    rangeChunkSize: SHEET_CHUNK,
    disableAutoFetch: true,
    disableStream: true,
  });
}

const drawingKey = (page: number, size: Size) =>
  `${String(page)}:${String(size.width)}x${String(size.height)}`;

/** The one place that knows the PDF library, so that tests can stand in for it. */
export async function openSheet(url: string, hooks: SheetHooks): Promise<Sheet> {
  const source = createSheetSource(url, hooks.renewUrl);
  const first = await source.read(
    0,
    SHEET_CHUNK,
    AbortSignal.any([hooks.signal, AbortSignal.timeout(FIRST_READ_MS)]),
  );
  let isOpen = false;
  let failOpening: (error: unknown) => void = () => undefined;
  const failedWhileOpening = new Promise<never>((_, reject) => {
    failOpening = reject;
  });
  // A worker of this sheet's own, so that what it reports is about this file.
  const port = new SheetWorker();
  const stopWatching = watchWarnings(port, hooks.onProblem);
  // Its file may be gone, as after a release: nothing would ever answer.
  let isDead = false;
  port.addEventListener('error', () => {
    if (isOpen) return;
    isDead = true;
    failOpening(new Error('The sheet worker could not be started.'));
  });
  const worker = PDFWorker.create({ port });
  const task = loadingTask(source, first, worker, (error) => {
    if (isOpen) hooks.onFailure(error);
    else failOpening(error);
  });
  const end = () => {
    worker.destroy();
    port.terminate();
  };
  const close = () => {
    stopWatching();
    const destroyed = task.destroy();
    // A worker that never started answers nothing, so there is nothing to wait for.
    if (isDead) end();
    else void destroyed.finally(end);
  };
  const document = await Promise.race([task.promise, failedWhileOpening]).catch(
    (error: unknown) => {
      close();
      throw error;
    },
  );
  isOpen = true;
  // What each canvas last finished drawing. Past the cap, zooming changes only its size on screen.
  const finished = new WeakMap<HTMLCanvasElement, string>();

  /** Runs one drawing of one page, so that either kind can be cancelled the same way. */
  function draw<Result>(
    number: number,
    plan: (page: PDFPageProxy) => {
      canvas: HTMLCanvasElement;
      /** Absent when the canvas already holds this drawing. */
      viewport?: PageViewport;
      result: Result;
    },
  ): SheetRender<Result> {
    let isCancelled = false;
    let stop = () => {
      isCancelled = true;
    };
    const done = document.getPage(number).then(async (page) => {
      if (isCancelled) return undefined;
      const { canvas, viewport, result } = plan(page);
      if (!viewport) return result;
      finished.delete(canvas);
      const rendering = page.render({ canvas, viewport });
      stop = () => {
        rendering.cancel();
      };
      await rendering.promise;
      finished.set(canvas, drawingKey(number, canvas));
      return result;
    });
    return {
      done,
      cancel: () => {
        stop();
      },
    };
  }

  return {
    pageCount: document.numPages,
    render: (number, canvas, cssWidth) =>
      draw(number, (page) => {
        const natural = page.getViewport({ scale: 1 });
        const { scale, isSharp } = pageScale(natural, cssWidth, window.devicePixelRatio);
        const viewport = page.getViewport({ scale });
        const width = Math.floor(cssWidth);
        const height = Math.floor((cssWidth * natural.height) / natural.width);
        const size = { width: Math.floor(viewport.width), height: Math.floor(viewport.height) };
        canvas.style.width = `${String(width)}px`;
        const result = { width, height, isSharp, natural };
        if (finished.get(canvas) === drawingKey(number, size)) return { canvas, result };
        canvas.width = size.width;
        canvas.height = size.height;
        return { canvas, viewport, result };
      }),
    renderRegion: (number, canvas, cssWidth, region) =>
      draw(number, (page) => {
        const ratio = regionRatio(region, window.devicePixelRatio);
        const viewport = page.getViewport({
          scale: (cssWidth / page.getViewport({ scale: 1 }).width) * ratio,
          offsetX: -region.x * ratio,
          offsetY: -region.y * ratio,
        });
        canvas.width = Math.floor(region.width * ratio);
        canvas.height = Math.floor(region.height * ratio);
        return { canvas, viewport, result: region };
      }),
    destroy: close,
  };
}

/** A file the person has just chosen, opened to read its words; nothing of it is drawn. */
export async function openChosenPdf(
  data: Uint8Array,
  signal: AbortSignal,
): Promise<{ readonly document: PDFDocumentProxy; readonly close: () => void }> {
  const port = new SheetWorker();
  const worker = PDFWorker.create({ port });
  const task = getDocument({
    data,
    worker,
    cMapUrl: assets('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assets('standard_fonts'),
    wasmUrl: assets('wasm'),
    useSystemFonts: false,
  });
  const close = () => {
    void task.destroy().finally(() => {
      worker.destroy();
      port.terminate();
    });
  };
  const gaveUp = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => {
      reject(new Error('Reading the file took too long.'));
    });
  });
  try {
    return { document: await Promise.race([task.promise, gaveUp]), close };
  } catch (error) {
    close();
    throw error;
  }
}
