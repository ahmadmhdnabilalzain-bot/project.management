import {
  getDocument,
  GlobalWorkerOptions,
  PDFDataRangeTransport,
  version,
  type PageViewport,
  type PDFPageProxy,
} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { pageScale, regionRatio, type Region, type Size } from './sheet-geometry';
import { createSheetSource, type SheetPart, type SheetSource } from './sheet-source';

GlobalWorkerOptions.workerSrc = workerUrl;

/** The first read, and the size of the later ones. */
export const SHEET_CHUNK = 65_536;
/** A first read that has not answered by then is not going to. */
export const FIRST_READ_MS = 30_000;
/** An A0 scan at 300 dpi is 139 million. A larger picture would exhaust a tablet's memory. */
export const MAX_IMAGE_PIXELS = 150_000_000;

/** Served by the `pm-pdfjs-assets` Vite plugin. */
const assets = (folder: string): string =>
  new URL(`/assets/pdfjs-${version}/${folder}/`, window.location.origin).href;

/** What a page was drawn as: its size on screen, and whether it is as sharp as the screen. */
export interface DrawnPage extends Size {
  readonly isSharp: boolean;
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
  /** Aborted when nobody waits for the sheet any more. */
  readonly signal: AbortSignal;
  /** A new signed link for the same file. */
  readonly renewUrl: () => Promise<string>;
  /** A later read failed: the sheet cannot be drawn any further. */
  readonly onFailure: (error: unknown) => void;
}

/** A transport that reads through our own source, so that an expired link can be renewed. */
function loadingTask(source: SheetSource, first: SheetPart, fail: (error: unknown) => void) {
  const shared = {
    maxImageSize: MAX_IMAGE_PIXELS,
    cMapUrl: assets('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assets('standard_fonts'),
    wasmUrl: assets('wasm'),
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
  const task = loadingTask(source, first, (error) => {
    if (isOpen) hooks.onFailure(error);
    else failOpening(error);
  });
  const document = await Promise.race([task.promise, failedWhileOpening]).catch(
    (error: unknown) => {
      void task.destroy();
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
        const result = { width, height, isSharp };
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
    destroy: () => void task.destroy(),
  };
}
